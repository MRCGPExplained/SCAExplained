import { NextResponse, after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { withoutEmDashes } from "@/lib/prose";
import { gpRequested, statusAfterGrading, type GpColumns } from "@/lib/recording-state";
import { DEFAULT_GRADING_GUIDANCE, buildOutputContract, buildOutputSchema } from "@/lib/ai-defaults";
import { loadCaseRules, applyCaseRules, buildCaseRulesPrompt, buildCaseRulesOutputContract, buildAlignmentPrompt, type CaseRule, type CaseRuleAnswer, type FiredRule } from "@/lib/case-rules";
import { findTranscriptQuotes, quotesTranscript, buildQuoteRepairPrompt, type RepairTarget } from "@/lib/transcript-quotes";
import {
  buildSkillFrameworkPrompt,
  buildSkillsOutputContract,
  loadGradingSkills,
  applySkillAdjustment,
  applyTimeManagementCutoff,
  normaliseSkillAnswers,
  DEFAULT_SKILL_CONFIG,
  type SkillAnswer,
  type GradingSkill,
  type Grade as SkillGrade,
} from "@/lib/skill-framework";
import {
  getCurrentPricing,
  claudeCostUsd,
  deepgramBillableMinutes,
  deepgramCostUsd,
  dailyCostUsd,
  usdToGbp,
  type ClaudeTokens,
} from "@/lib/pricing";
import { getMeetingUsage } from "@/lib/daily";
import { buildConsultationLedger } from "@/lib/consultation-costs";
import { computeCmItemStates, type CmItemStates, type CachedSplit } from "@/lib/cm-items";

const DEEPGRAM_MODEL = "nova-2-medical";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300; // up to 5 min for transcription + grading

/**
 * Deepgram returns nothing, or near-nothing, for silent, inaudible or heavily
 * mumbled audio. Grading from that would force the model to invent
 * plausible-sounding scores with no basis, so refuse instead.
 *
 * Checked while the take is still free, before anything is written, so a
 * silent one never reaches the candidate as something they could spend a GP
 * review on.
 */
function assertTranscribable(transcript: string): void {
  const wordCount = transcript.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount < 15) {
    throw new Error(
      `Transcript too short to grade (${wordCount} words). The audio may be silent, unintelligible, or it failed to capture.`
    );
  }
}

interface RouteParams {
  params: Promise<{ id: string }>;
}

type Grade = "CF" | "F" | "P" | "CP";

interface GradeResult {
  data_gathering: Grade;
  clinical_management: Grade;
  relating_to_others: Grade;
  comment_data_gathering: string;
  comment_clinical_management: string;
  comment_relating_to_others: string;
  focus_for_next_time: string;
  // Present only when skill grading is enabled. The model answers the skill
  // questions; the grade adjustment itself is computed in code.
  skills_assessment?: { skills?: SkillAnswer[] };
  // Present only for stations that have case rules.
  case_checks?: CaseRuleAnswer[];
}

interface ClaudeUsageRaw {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

interface DeepgramUtterance {
  start: number;
  end: number;
  transcript: string;
}

interface TranscriptionResult {
  utterances: DeepgramUtterance[];
  durationSec: number;
  requestId: string | null;
}

interface DeepgramResponse {
  metadata?: {
    duration?: number;
    request_id?: string;
  };
  results?: {
    utterances?: DeepgramUtterance[];
    channels?: Array<{
      alternatives?: Array<{ transcript: string }>;
    }>;
  };
}

// Deepgram transcription for a single audio file. Returns the utterances plus
// the billing metadata (audio duration + request id) so cost can be recorded.
async function transcribeAudio(audioBuffer: Buffer): Promise<TranscriptionResult> {
  const res = await fetch(
    `https://api.deepgram.com/v1/listen?model=${DEEPGRAM_MODEL}&punctuate=true&utterances=true`,
    {
      method: "POST",
      headers: {
        Authorization: `Token ${process.env.DEEPGRAM_API_KEY}`,
        "Content-Type": "audio/webm",
      },
      body: audioBuffer as unknown as BodyInit,
    }
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Deepgram ${res.status}: ${body}`);
  }

  const data = (await res.json()) as DeepgramResponse;
  return {
    utterances: data?.results?.utterances ?? [],
    durationSec: data?.metadata?.duration ?? 0,
    requestId: data?.metadata?.request_id ?? null,
  };
}

// Merge doctor + patient utterances chronologically into a readable transcript
function buildTranscript(
  doctorUtterances: DeepgramUtterance[],
  patientUtterances: DeepgramUtterance[]
): string {
  const all = [
    ...doctorUtterances.map((u) => ({ ...u, speaker: "Doctor" as const })),
    ...patientUtterances.map((u) => ({ ...u, speaker: "Patient" as const })),
  ].sort((a, b) => a.start - b.start);

  return all
    .map((u) => {
      const mins = Math.floor(u.start / 60);
      const secs = Math.floor(u.start % 60).toString().padStart(2, "0");
      return `[${mins}:${secs}] ${u.speaker}: ${u.transcript}`;
    })
    .join("\n");
}


const GRADING_MODEL = "claude-haiku-4-5-20251001";

// Output scales with consultation length: three domains × three sentences,
// plus a focus line. Plain grading has come in at 303-644 tokens.
//
// Skill grading adds far more than it looks — thirteen skills, each with a
// comment and often an improvement, plus case checks with their findings.
// A 2000 ceiling truncated on the first real run; 6000 then truncated on
// roughly one grading in five of the longer station 1 consultations, measured
// over forty runs. Truncation is not a worse report, it is no report: the JSON
// stops mid-string and the whole grading fails.
//
// Twenty thousand is deliberately far more than any grading uses. Haiku runs
// at 2,500-3,200 output tokens and Sonnet at around 10,350, measured over
// twenty gradings, so a ceiling sized for Haiku would truncate every Sonnet
// response. Output is billed per token generated, not per token allowed, so
// the headroom is free, and the previous three ceilings were each set just
// above the largest response seen at the time, which is how they came to be
// too low three times.
const GRADING_MAX_TOKENS = 20000;

interface GradeWithUsage {
  grades: GradeResult;
  model: string;
  tokens: ClaudeTokens;
}

// Grade the consultation with Claude. Returns the grades plus the token usage
// so the cost of the call can be recorded.
async function gradeWithClaude(
  stationContext: string,
  transcript: string,
  opts: { customPrompt?: string; skills?: GradingSkill[]; stationNotes?: Record<string, string>; skillPrompt?: string | null; caseRules?: CaseRule[]; model: string }
): Promise<GradeWithUsage> {
  // Guidance is replaceable by an admin; the skill framework and the output
  // contract are not, so a custom prompt can change how Claude grades but can
  // never break how it replies.
  const skills = opts.skills ?? [];
  const rules = opts.caseRules ?? [];
  const systemPrompt = [
    opts.customPrompt?.trim() || DEFAULT_GRADING_GUIDANCE,
    skills.length ? buildSkillFrameworkPrompt(skills, opts.stationNotes ?? {}, opts.skillPrompt) : null,
    rules.length ? buildCaseRulesPrompt(rules) : null,
    buildOutputContract(
      skills.length ? buildSkillsOutputContract(skills) : null,
      rules.length ? buildCaseRulesOutputContract(rules) : null
    ),
  ]
    .filter(Boolean)
    .join("\n\n");

  const userMessage = `STATION CONTEXT:\n${stationContext}\n\nCONSULTATION TRANSCRIPT:\n${transcript}\n\nPlease grade this consultation.`;

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: opts.model,
      max_tokens: GRADING_MAX_TOKENS,
      system: systemPrompt,
      messages: [{ role: "user", content: userMessage }],
      // Enforced at generation, so a stray quote mark inside a comment can no
      // longer cost the whole grading. The contract text above still carries
      // what to write; this only guarantees the shape it arrives in.
      output_config: {
        format: {
          type: "json_schema",
          schema: buildOutputSchema(
            skills.map((s) => s.skill_key),
            rules.map((r) => r.id)
          ),
        },
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Claude ${res.status}: ${body}`);
  }

  const data = await res.json();

  // Hitting the token ceiling truncates the JSON mid-string, so JSON.parse
  // fails with a confusing "invalid JSON" further down. Name it precisely
  // instead — this is what silently broke grading on long consultations.
  if (data.stop_reason === "max_tokens") {
    throw new Error(
      `Claude response hit the ${GRADING_MAX_TOKENS}-token ceiling and was truncated (${data.usage?.output_tokens ?? "?"} output tokens). Raise GRADING_MAX_TOKENS.`
    );
  }

  // Every text block, not just the first: a response split across blocks would
  // otherwise be silently cut at the join.
  const raw = ((data.content ?? []) as { type?: string; text?: string }[])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("")
    .trim();
  // Strip markdown code fences Claude sometimes adds despite instructions
  const text = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

  const usage = (data.usage ?? {}) as ClaudeUsageRaw;
  const tokens: ClaudeTokens = {
    input_tokens: usage.input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? 0,
    cache_creation_tokens: usage.cache_creation_input_tokens ?? 0,
    cache_read_tokens: usage.cache_read_input_tokens ?? 0,
  };

  try {
    return { grades: JSON.parse(text) as GradeResult, model: data.model ?? opts.model, tokens };
  } catch {
    // The tail is what identifies the failure: a response that stops mid-string
    // was truncated, one that ends on a brace was malformed. Two hundred
    // characters of the head told neither story, so both ends are logged along
    // with the stop reason and the length.
    console.error(
      `[recordings/process] unparseable grading response. stop_reason=${data.stop_reason}, ` +
        `output_tokens=${usage.output_tokens}, chars=${text.length}\n` +
        `HEAD: ${text.slice(0, 400)}\nTAIL: ${text.slice(-400)}`
    );
    throw new Error(
      `Claude returned invalid JSON (stop_reason=${data.stop_reason}, ${text.length} chars). Ends: ${text.slice(-120)}`
    );
  }
}

/**
 * Whether a quoting comment is rewritten or merely recorded.
 *
 * The prompt already asks for no quoting and mostly gets it. Rewriting is a
 * second Claude call per affected consultation, which is real money for a
 * problem that is a readability one, so the default is to measure how often the
 * prompt fails rather than pay to correct it every time. Flip to true to make
 * the rule a guarantee.
 */
const REWRITE_QUOTED_COMMENTS = false;

/**
 * Rewrites any comment that quotes the transcript, and returns what it changed.
 *
 * Asking the model not to quote is not a control: the same instruction produced
 * 1, 7 and 10 quoting comments across three runs of the same two recordings, so
 * the check has to happen after the fact. `findTranscriptQuotes` decides what
 * counts, mechanically, and only the comments that fail are sent back.
 *
 * Grades are never re-requested. They are already settled, and regrading to fix
 * prose could change them, which is a much worse outcome than a quotation.
 */
async function repairQuotedComments(
  comments: Record<string, string | undefined>,
  transcript: string,
  model: string
): Promise<{ fixed: Record<string, string>; tokens: ClaudeTokens | null; remaining: number }> {
  const targets: RepairTarget[] = [];
  for (const [key, comment] of Object.entries(comments)) {
    if (!comment) continue;
    const quotes = findTranscriptQuotes(comment, transcript);
    if (quotes.length) targets.push({ key, comment, quotes });
  }

  if (!targets.length) return { fixed: {}, tokens: null, remaining: 0 };

  // Detection is free; the rewrite is a second Claude call. Off by default, so
  // the prompt does the work and this only records how often the prompt failed.
  // Turn on to guarantee the rule rather than merely measure it.
  if (!REWRITE_QUOTED_COMMENTS) {
    console.warn(
      `[recordings/process] ${targets.length} comment(s) quote the transcript, rewrite disabled: ` +
        targets.map((t) => `${t.key} (${t.quotes[0]?.slice(0, 60)})`).join("; ")
    );
    return { fixed: {}, tokens: null, remaining: targets.length };
  }

  console.log(`[recordings/process] rewriting ${targets.length} quoting comment(s)`);

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 2000,
      messages: [{ role: "user", content: buildQuoteRepairPrompt(targets) }],
    }),
  });

  // A failed rewrite must never fail the grading. The original comment is
  // worse for quoting, not unusable, so it stands and the run continues.
  if (!res.ok) {
    console.error(`[recordings/process] quote repair failed: Claude ${res.status}`);
    return { fixed: {}, tokens: null, remaining: targets.length };
  }

  const data = await res.json();
  const raw = (data.content?.[0]?.text ?? "").trim();
  const text = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

  const usage = (data.usage ?? {}) as ClaudeUsageRaw;
  const tokens: ClaudeTokens = {
    input_tokens: usage.input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? 0,
    cache_creation_tokens: usage.cache_creation_input_tokens ?? 0,
    cache_read_tokens: usage.cache_read_input_tokens ?? 0,
  };

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    console.error(`[recordings/process] quote repair returned invalid JSON: ${text.slice(0, 200)}`);
    return { fixed: {}, tokens, remaining: targets.length };
  }

  const fixed: Record<string, string> = {};
  let remaining = 0;
  for (const target of targets) {
    const rewritten = parsed[target.key];
    // Only accept a rewrite that actually stopped quoting. One that still
    // quotes is no better than what it replaces, so the original stands.
    if (typeof rewritten === "string" && rewritten.trim() && !quotesTranscript(rewritten, transcript)) {
      fixed[target.key] = rewritten.trim();
    } else {
      remaining++;
    }
  }

  if (remaining) console.warn(`[recordings/process] ${remaining} comment(s) still quoting after rewrite`);
  return { fixed, tokens, remaining };
}

/**
 * Brings the rest of the report into line with a fired case rule.
 *
 * Runs only when a rule actually fired, which is a flag rather than a guess, so
 * the cost lands on the rare consultation where an examiner has overruled the
 * model and nowhere else. Cheap because the transcript is not re-sent: the
 * question is whether the report contradicts itself, not what happened.
 */
async function alignReportToCaseRules(
  fired: FiredRule[],
  rules: CaseRule[],
  texts: Record<string, string | undefined>,
  model: string
): Promise<{ fixed: Record<string, string>; tokens: ClaudeTokens | null }> {
  const present = Object.fromEntries(
    Object.entries(texts).filter(([, v]) => v?.trim()) as [string, string][]
  );
  if (!fired.length || !Object.keys(present).length) return { fixed: {}, tokens: null };

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 3000,
      messages: [{ role: "user", content: buildAlignmentPrompt(fired, rules, present) }],
    }),
  });

  // A failed alignment must never fail the grading. An inconsistent report is
  // worse than a consistent one and better than none.
  if (!res.ok) {
    console.error(`[recordings/process] alignment failed: Claude ${res.status}`);
    return { fixed: {}, tokens: null };
  }

  const data = await res.json();
  const raw = (data.content?.[0]?.text ?? "").trim();
  const text = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

  const usage = (data.usage ?? {}) as ClaudeUsageRaw;
  const tokens: ClaudeTokens = {
    input_tokens: usage.input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? 0,
    cache_creation_tokens: usage.cache_creation_input_tokens ?? 0,
    cache_read_tokens: usage.cache_read_input_tokens ?? 0,
  };

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    console.error(`[recordings/process] alignment returned invalid JSON: ${text.slice(0, 200)}`);
    return { fixed: {}, tokens };
  }

  const fixed: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    // Only keys that were sent, so a hallucinated key cannot invent a comment.
    if (key in present && typeof value === "string" && value.trim()) fixed[key] = value.trim();
  }

  if (Object.keys(fixed).length) {
    console.log(`[recordings/process] realigned after case rule: ${Object.keys(fixed).join(", ")}`);
  }
  return { fixed, tokens };
}

// Sample transcript injected when ?spike=1 — skips Deepgram entirely
const SPIKE_TRANSCRIPT = `[0:00] Doctor: Good morning, please come in and take a seat. So how can I help you today?
[0:08] Patient: Morning. I've been getting this chest pain on and off for about three weeks now. It's been worrying me.
[0:16] Doctor: I'm sorry to hear that. Can you tell me more about the pain? Where exactly is it?
[0:22] Patient: It's sort of here, in the centre of my chest. Sometimes it goes up into my throat a bit.
[0:30] Doctor: And when does it tend to come on?
[0:34] Patient: Mainly after eating. Especially if I eat a big meal or something spicy. It's worse when I lie down at night.
[0:42] Doctor: How long does each episode last?
[0:45] Patient: Maybe twenty, thirty minutes. Then it settles on its own.
[0:50] Doctor: Have you noticed anything that makes it better or worse?
[0:54] Patient: Sitting up helps. And I had some Gaviscon left over from before — that seemed to help a bit.
[1:02] Doctor: That's useful to know. Have you had anything like this before?
[1:06] Patient: I had a bit of heartburn when I was pregnant, about five years ago. But nothing like this since then.
[1:13] Doctor: Any difficulty swallowing, or feeling like food is sticking?
[1:17] Patient: No, nothing like that.
[1:19] Doctor: Any nausea, vomiting, or have you noticed any blood in your vomit or stools?
[1:24] Patient: No, none of that. My stools have been normal.
[1:28] Doctor: Any weight loss recently?
[1:30] Patient: I've actually put on a bit of weight over the last year. Desk job.
[1:35] Doctor: I see. Any shortness of breath or palpitations with the chest pain?
[1:40] Patient: No, my breathing's fine. The pain doesn't come on with exercise either — only with food and lying down.
[1:48] Doctor: That's helpful. Any significant medical history — anything you see your GP for regularly?
[1:54] Patient: I'm on the pill and that's about it. I had my blood pressure checked a few months ago and it was normal.
[2:02] Doctor: Any family history of heart problems?
[2:06] Patient: My dad had a heart attack at sixty-two. That's partly why I'm here, to be honest.
[2:12] Doctor: That's completely understandable. Do you smoke or drink?
[2:16] Patient: I gave up smoking three years ago. I drink maybe a glass of wine most evenings.
[2:22] Doctor: Okay. And tell me — what were you worried this might be?
[2:27] Patient: Obviously I was worried it might be my heart. But actually the more I read online, the more it sounded like it could be acid reflux or something like that.
[2:37] Doctor: That's a very reasonable thought. The pattern you're describing — coming on after food, relieved by sitting up, responding to Gaviscon — does sound much more in keeping with acid reflux, or gastro-oesophageal reflux disease as we call it, rather than a cardiac cause. The fact that it doesn't come on with exertion is also reassuring.
[2:58] Patient: That is reassuring. So you don't think I need any heart tests?
[3:03] Doctor: Given the typical reflux pattern and your age and that it's consistently food-related, I'm not concerned about your heart. But I do want to examine you today and take your blood pressure, and I'll arrange some routine bloods including a check of your haemoglobin to make sure there's no anaemia.
[3:20] Patient: Okay, that sounds fine.
[3:23] Doctor: In terms of treatment, I'd like to start you on a medication called a proton pump inhibitor — omeprazole 20mg once a day before breakfast. We'd try that for four to eight weeks and see how you get on.
[3:35] Patient: Is that safe to take long-term?
[3:38] Doctor: It's very well-tolerated short-term. If you need it longer term we'd review that together, but for now a trial course is the right approach. There are also some lifestyle measures that can help — avoiding large meals, not eating for two to three hours before bed, raising the head of your bed slightly, and perhaps cutting back on the wine a little as alcohol can relax the valve that keeps acid down.
[4:02] Patient: I'll try the wine thing. Not sure about the bed head!
[4:06] Doctor: Fair enough. I'd also want to see you back in four to six weeks to see how you're getting on. If the omeprazole hasn't helped by then, or if you develop any new symptoms — difficulty swallowing, vomiting blood, significant weight loss — come in sooner. Those would be things I'd want to investigate further.
[4:24] Patient: Right, that makes sense. Should I stop the Gaviscon?
[4:27] Doctor: You can continue to use it as a top-up if you need it, especially before bed. It works differently to omeprazole so they complement each other.
[4:35] Patient: Great, that's really helpful. Thanks.
[4:38] Doctor: Not at all. I'll examine you now and then we'll get those bloods organised.`;

export async function POST(req: Request, { params }: RouteParams) {
  const { id: recordingId } = await params;
  const url = new URL(req.url);
  const isSpike = url.searchParams.get("spike") === "1";

  /*
    The pipeline is two halves with a decision between them.

    Transcribing is cheap (9p) and happens to every take. Grading is 30p,
    which is most of the bill, and now costs the candidate an AI credit — so
    it cannot happen just because a recording finished. `stage=transcribe`
    stops at the transcript and leaves the recording in `transcribed`;
    `stage=grade` picks it up from there once someone has decided to spend.

    The seam already existed: the transcript is checkpointed the moment it
    exists so a failed grading run can retry without re-billing Deepgram,
    and the top of this route already reuses a stored transcript when it
    finds one. All that is new is stopping in between.
  */
  const stage = url.searchParams.get("stage") === "grade" ? "grade" : "transcribe";

  // Validate internal caller
  const internalKey = req.headers.get("x-internal-key") ?? "";
  const expectedKey = process.env.INTERNAL_API_KEY ?? "";
  if (expectedKey && internalKey !== expectedKey) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: "Server config error" }, { status: 500 });

  // Fetch recording + station data
  const { data: recording } = await admin
    .from("station_recordings")
    .select("id, station_number, doctor_user_id, doctor_audio_path, patient_audio_path, status, transcript_formatted, transcript_raw, gp_requested_at, submitted_for_review_at, examiner_reviewed_at, sent_to_candidate_at, discarded_at")
    .eq("id", recordingId)
    .single<{
      id: string;
      station_number: number;
      doctor_user_id: string;
      doctor_audio_path: string | null;
      patient_audio_path: string | null;
      status: string;
      transcript_formatted: string | null;
      transcript_raw: unknown;
      // Where the GP had got to. Carried so no exit from this route has to
      // guess, and so none of them writes a status that hides the row.
      gp_requested_at: string | null;
      submitted_for_review_at: string | null;
      examiner_reviewed_at: string | null;
      sent_to_candidate_at: string | null;
      discarded_at: string | null;
    }>();

  if (!recording) return NextResponse.json({ error: "Recording not found" }, { status: 404 });

  // Each stage has one state it may start from, so a double-fire cannot
  // transcribe twice or, more expensively, grade twice. The caller claims
  // `transcribed` -> `grading` with a conditional update before it gets
  // here, so a second click finds nothing to claim and never reaches this.
  const expectedStatus = stage === "grade" ? "grading" : "processing";
  if (recording.status !== expectedStatus) {
    return NextResponse.json(
      { error: `Recording is ${recording.status}, expected ${expectedStatus} for stage=${stage}` },
      { status: 409 }
    );
  }
  if (stage === "grade" && !recording.transcript_formatted) {
    return NextResponse.json({ error: "Nothing to grade: no transcript" }, { status: 409 });
  }

  // Fetch runtime settings once
  const { data: settingsRows } = await admin
    .from("site_settings")
    .select("key, value")
    .in("key", ["deepgram_enabled", "ai_grading_prompt", "vercel_plan", "skill_grading_enabled", "grading_model", "skill_threshold_up", "skill_threshold_down", "skill_min_assessable", "skill_framework_version", "skill_cap_rto", "skill_prompt"]);

  const settingsMap = new Map(
    ((settingsRows ?? []) as { key: string; value: string }[]).map((r) => [r.key, r.value])
  );
  const deepgramEnabled = settingsMap.get("deepgram_enabled") === "true"; // must be explicitly on
  const vercelPlan = settingsMap.get("vercel_plan") ?? "pro"; // default pro
  const customPrompt = settingsMap.get("ai_grading_prompt") ?? undefined;
  // Off unless explicitly enabled, so the pipeline behaves exactly as before
  // until someone turns it on.
  const skillGrading = settingsMap.get("skill_grading_enabled") === "true";
  const gradingModel = settingsMap.get("grading_model")?.trim() || GRADING_MODEL;
  const skillConfig = {
    thresholdUp: Number(settingsMap.get("skill_threshold_up")) || DEFAULT_SKILL_CONFIG.thresholdUp,
    thresholdDown: Number(settingsMap.get("skill_threshold_down")) || DEFAULT_SKILL_CONFIG.thresholdDown,
    minAssessable: Number(settingsMap.get("skill_min_assessable")) || DEFAULT_SKILL_CONFIG.minAssessable,
    frameworkVersion: Number(settingsMap.get("skill_framework_version")) || DEFAULT_SKILL_CONFIG.frameworkVersion,
    capEnabled: settingsMap.get("skill_cap_rto") === "true",
  };

  // If Deepgram is disabled, skip AI grading — the candidate can still
  // choose to Submit for GP Review with no AI pre-assessment shown.
  if (!deepgramEnabled || vercelPlan === "hobby") {
    // Not a blind "ai_graded". This runs before any work is done, so a row a
    // GP was already reviewing would have been written out of the queue by a
    // button that did nothing at all.
    await admin
      .from("station_recordings")
      .update({ status: statusAfterGrading(recording) })
      .eq("id", recordingId);

    return NextResponse.json({ ok: true, skipped: "deepgram_disabled" });
  }

  // The actual pipeline (transcription + grading) can take several minutes —
  // longer than whatever caller is awaiting this fetch (e.g. the upload
  // route's after()). Acknowledge now and do the real work in our own
  // after(), which gets this route's full maxDuration independent of the
  // caller's budget, so a slow grading run can't get severed mid-flight.
  after(async () => {
    /*
      The error is read, not discarded.

      This select names every column the grading needs, so a column that is
      not there yet fails the whole query: PostgREST answers 42703 and
      supabase-js hands back data: null. Nothing here can run without the
      station, and `station.management` further down would throw a
      TypeError with no hint as to why - which is exactly what happened
      when management_split was added to this list before the column
      existed. One line of log turns a confusing crash into the sentence
      that fixes it.
    */
    const { data: station, error: stationErr } = await admin
      .from("stations")
      .select(
        "id, title, dilemma, reason_for_consultation, pmh, medications_and_allergies, recent_notes, opening_statement, if_asked_further, only_if_asked, social_history, ice_ideas, ice_concerns, ice_expectations, question_for_doctor, data_gathering, management, skill_notes, marking_notes_data_gathering, marking_notes_clinical_management, marking_notes_relating_to_others, management_split"
      )
      .eq("number", recording.station_number)
      .single<{
        id: string;
        title: string;
        dilemma: string | null;
        reason_for_consultation: string;
        pmh: string[];
        medications_and_allergies: string[];
        recent_notes: string | null;
        opening_statement: string;
        if_asked_further: string;
        only_if_asked: string[];
        social_history: string;
        ice_ideas: string;
        ice_concerns: string;
        ice_expectations: string;
        question_for_doctor: string[] | null;
        data_gathering: string[];
        management: string[];
        management_split: CachedSplit | null;
        skill_notes: Record<string, string> | null;
        marking_notes_data_gathering: string | null;
        marking_notes_clinical_management: string | null;
        marking_notes_relating_to_others: string | null;
      }>();

    if (stationErr || !station) {
      console.error(
        `[recordings/process] station ${recording.station_number} could not be loaded: ` +
          `${stationErr?.message ?? "no row"}. Grading cannot run without it.`
      );
    }

    // Load the pricing version once for all cost calculations in this run.
    const pricing = await getCurrentPricing(admin);

    try {
      let transcriptFormatted: string;
      let transcriptRaw: unknown;

      if (recording.transcript_formatted) {
        // A prior attempt already transcribed this (e.g. a retry after grading
        // failed) — reuse it instead of re-downloading and re-transcribing.
        console.log("[recordings/process] reusing existing transcript", recordingId);
        transcriptFormatted = recording.transcript_formatted;
        transcriptRaw = recording.transcript_raw;
      } else if (isSpike) {
        // Skip Deepgram — use sample consultation transcript
        transcriptFormatted = SPIKE_TRANSCRIPT;
        transcriptRaw = { spike: true };
      } else {
        // Download both audio files from storage
        const [{ data: doctorBlob }, { data: patientBlob }] = await Promise.all([
          admin.storage.from("consultation-recordings").download(recording.doctor_audio_path!),
          admin.storage.from("consultation-recordings").download(recording.patient_audio_path!),
        ]);

        if (!doctorBlob || !patientBlob) throw new Error("Could not download audio files");

        const [doctorBuf, patientBuf] = await Promise.all([
          doctorBlob.arrayBuffer().then(Buffer.from),
          patientBlob.arrayBuffer().then(Buffer.from),
        ]);

        // Transcribe both tracks in parallel
        const [doctorTx, patientTx] = await Promise.all([
          transcribeAudio(doctorBuf),
          transcribeAudio(patientBuf),
        ]);

        transcriptFormatted = buildTranscript(doctorTx.utterances, patientTx.utterances);
        transcriptRaw = { doctor: doctorTx.utterances, patient: patientTx.utterances };

        // The silent-audio guard runs here, before anything is written, so
        // that the transcript and the status can go in together below. It used
        // to sit after the checkpoint, which forced the write to be split in
        // two.
        assertTranscribable(transcriptFormatted);

        /*
          Transcript and status in ONE update.

          These were two writes with the Deepgram billing insert between them,
          and a recording was found afterwards holding a complete, readable
          transcript while its status still said "transcribing". The catch
          below had not run either, which is the signature of the function
          being killed rather than throwing: maxDuration is 300s and two
          twelve-minute tracks have to be downloaded and transcribed inside
          it. Nothing in the system ever unsticks that row.

          Written together, the recording is either untranscribed or
          transcribed, and there is no window in between to die in.
        */
        const { error: saveErr } = await admin
          .from("station_recordings")
          .update({
            transcript_formatted: transcriptFormatted,
            transcript_raw: transcriptRaw,
            ...(stage === "transcribe"
              ? { status: "transcribed", transcribed_at: new Date().toISOString() }
              : {}),
          })
          .eq("id", recordingId);

        // Throw on a refused write. supabase-js does not: it returns
        // { data, error }, and this call used to discard the error unread.
        // A CHECK constraint that had never been widened to allow
        // "transcribed" rejected every one of these, the refusal went
        // nowhere, the function returned as though it had worked, and the
        // recording kept its old status forever with no exception and no log
        // line. Silence is the worst possible outcome here: better to fail
        // loudly and land in the catch, which records the reason on the row.
        if (saveErr) throw new Error(`Could not save transcript: ${saveErr.message}`);

        // Deepgram usage + cost for both tracks, after the recording is safe
        // and in its own try. This is a billing ledger: if it fails, the cost
        // report is incomplete, which is a far smaller problem than losing
        // someone's consultation because an insert into a reporting table
        // threw.
        if (pricing) {
          try {
            for (const [role, tx] of [["doctor", doctorTx], ["patient", patientTx]] as const) {
              const billable = deepgramBillableMinutes(tx.durationSec);
              const costUsd = deepgramCostUsd(billable, pricing);
              await admin.from("deepgram_usage").insert({
                recording_id: recordingId,
                role,
                audio_duration_s: tx.durationSec,
                billable_min: billable,
                model: DEEPGRAM_MODEL,
                request_id: tx.requestId,
                cost_usd: costUsd,
                cost_gbp: usdToGbp(costUsd, pricing),
                pricing_version_id: pricing.id,
              });
            }
          } catch (e) {
            console.error("[recordings/process] deepgram_usage insert failed", recordingId, e);
          }
        }
      }

      // Also guards a transcript reused from a previous run, which does not
      // pass through the fresh-transcription branch above.
      assertTranscribable(transcriptFormatted);

      /*
        End of the free half. The transcript exists, it has words in it, and
        nobody has been charged anything. What happens next is the
        candidate's decision, so stop here and wait to be asked. The status
        was already set alongside the transcript above.
      */
      if (stage === "transcribe") {
        console.log("[recordings/process] transcribed, awaiting a decision", recordingId);
        return;
      }

      // Build station context for the grading prompt
      const stationContext = [
        `Station: ${station?.title ?? `Station ${recording.station_number}`}`,
        station?.dilemma ? `The dilemma at the heart of this case (what the doctor must navigate): ${station.dilemma}` : null,
        station?.reason_for_consultation ? `Reason for consultation: ${station.reason_for_consultation}` : null,
        station?.pmh?.length ? `Past medical history: ${station.pmh.join("; ")}` : null,
        station?.medications_and_allergies?.length
          ? `Medications and allergies: ${station.medications_and_allergies.join("; ")}`
          : null,
        station?.recent_notes ? `Recent notes: ${station.recent_notes}` : null,
        station?.opening_statement ? `Opening: ${station.opening_statement}` : null,
        station?.if_asked_further ? `Further detail the patient can give if asked: ${station.if_asked_further}` : null,
        station?.only_if_asked?.length
          ? `Details the patient shares only if directly asked: ${station.only_if_asked.join("; ")}`
          : null,
        station?.social_history ? `Social history: ${station.social_history}` : null,
        station?.ice_ideas ? `Patient's ideas: ${station.ice_ideas}` : null,
        station?.ice_concerns ? `Patient's concerns: ${station.ice_concerns}` : null,
        station?.ice_expectations ? `Patient's expectations: ${station.ice_expectations}` : null,
        station?.question_for_doctor?.length ? `Questions the patient may ask the doctor: ${station.question_for_doctor.join("; ")}` : null,
        station?.data_gathering?.length
          ? `Key data gathering: ${station.data_gathering.join("; ")}`
          : null,
        station?.management?.length
          ? `Expected management: ${station.management.join("; ")}`
          : null,
        station?.marking_notes_data_gathering
          ? `Examiner notes (data gathering): ${station.marking_notes_data_gathering}`
          : null,
        station?.marking_notes_clinical_management
          ? `Examiner notes (clinical management): ${station.marking_notes_clinical_management}`
          : null,
        station?.marking_notes_relating_to_others
          ? `Examiner notes (relating to others): ${station.marking_notes_relating_to_others}`
          : null,
      ]
        .filter(Boolean)
        .join("\n");

      // Loaded per run so an edited question set takes effect immediately.
      const gradingSkills = skillGrading ? await loadGradingSkills(admin) : [];
      // Only stations that have rules pay for them: no rules, nothing added to
      // the prompt and nothing changed about how the run behaves.
      const caseRules = station?.id ? await loadCaseRules(admin, station.id) : [];

      const { grades, model: gradeModel, tokens } = await gradeWithClaude(stationContext, transcriptFormatted, {
        customPrompt,
        skills: gradingSkills,
        stationNotes: (station?.skill_notes ?? {}) as Record<string, string>,
        skillPrompt: settingsMap.get("skill_prompt") ?? null,
        caseRules,
        model: gradingModel,
      });

      // The model graded the domains and answered the skill questions. Moving
      // the grade is arithmetic, so it happens here rather than being asked of
      // the model — that is what makes it consistent and tunable.
      const parsedSkillAnswers: SkillAnswer[] = Array.isArray(grades.skills_assessment?.skills)
        ? grades.skills_assessment.skills
        : [];

      // Duplicates removed and improvements stripped from anything not marked
      // needs_improvement, before the count, the report or the examiner's copy
      // sees any of it.
      const normalised = normaliseSkillAnswers(parsedSkillAnswers, gradingSkills);
      const rawSkillAnswers = normalised.answers;
      if (normalised.duplicates.length) {
        console.warn(`[recordings/process] duplicate skill answers dropped: ${normalised.duplicates.join(", ")}`);
      }

      // Applied before anything downstream reads the answers, so the count, the
      // report and the examiner's copy all see the same corrected set.
      const cutoff = applyTimeManagementCutoff(rawSkillAnswers, transcriptFormatted);
      const skillAnswers = cutoff.answers;
      if (cutoff.applied) {
        console.log("[recordings/process] consultation under the pacing cutoff, time management not assessed");
      }

      // Costs nothing and needs no second call: the schema asks for an
      // improvement on every needs_improvement answer, so a missing one is the
      // model not holding up its end, and worth seeing in the logs rather than
      // discovering on a report.
      const missingImprovement = skillAnswers
        .filter((a) => a.rating === "needs_improvement" && !a.improvement?.trim())
        .map((a) => a.skill);
      if (missingImprovement.length) {
        console.warn(
          `[recordings/process] no improvement given for: ${missingImprovement.join(", ")}`
        );
      }

      /*
        The Clinical Management breakdown, item by item. See lib/cm-items.

        Runs BEFORE the grades are assembled, because its band IS the
        Clinical Management grade now:

          states -> band -> case rules -> chip -> comment

        It enters where the model's own grade enters, as
        baseline.clinical_management just below, so the skill adjustment and
        every floor and ceiling in station_case_rules still apply on top of
        it and still outrank it. That is why this moved up here rather than
        being wired where it used to sit, at the end: overriding finalGrades
        after applyCaseRules had already run would have discarded every rule
        the examiner wrote for the station, silently.

        A failure here is still not the grading's failure. cmItemStates comes
        back null, baseline falls through to the model's own clinical
        management grade, and the consultation is graded as it was before any
        of this existed - it just shows no breakdown.
      */
      let cmItemStates: CmItemStates | null = null;
      if (station?.management?.length) {
        try {
          /*
            A NARROW context, not the grading one.

            stationContext above carries "Expected management: <the whole
            list>" and the examiner marking notes. Handing that to the
            per-part checks lets a call asked "did the doctor say X" also
            read the full list and the note telling the marker how to treat
            that very item — which is the contamination the two-pass split
            exists to prevent, and on station 139 the note is specifically
            about the item most likely to swing. It is also not what was
            measured: the harness used these four fields and nothing else.

            Note what this costs now that the band counts: the marking notes
            no longer reach the Clinical Management grade at all. That is the
            trade — a grade that is purely the marksheet, checkable item by
            item, over one informed by notes nobody can audit afterwards.
          */
          const narrowContext = [
            station?.title ? `Station: ${station.title}` : null,
            station?.dilemma ? `The dilemma: ${station.dilemma}` : null,
            station?.pmh?.length ? `Past medical history: ${station.pmh.join("; ")}` : null,
            station?.social_history ? `Social history: ${station.social_history}` : null,
          ]
            .filter(Boolean)
            .join("\n");

          /*
            Read on its own, and allowed to fail.

            essential_items is NOT in the big select above, deliberately.
            That select names every column it needs, so one column that does
            not exist yet rejects the whole query with 42703 and takes every
            grading down with it - which is exactly what happened when
            management_split was listed before it had been created. The SQL
            for this column is in supabase/add-essential-items.sql and is run
            by hand, so there is a window where the code is deployed and the
            column is not there.

            Keeping it in its own query means that window costs nothing: the
            query fails, essentials come back null, and the band falls back
            to the model pass, which is what every station without essentials
            marked does anyway. Worth keeping even after the column exists -
            a feature that caps a grade should not be able to prevent one.
          */
          let essentialItems: number[] | null = null;
          let essentialItemsHash: string | null = null;
          {
            const { data: ess, error: essErr } = await admin
              .from("stations")
              .select("essential_items, essential_items_hash")
              .eq("number", recording.station_number)
              .single<{ essential_items: number[] | null; essential_items_hash: string | null }>();
            if (essErr) {
              console.warn(
                `[recordings/process] essential_items unavailable (${essErr.message}) — band falls back to the model pass. Has supabase/add-essential-items.sql been run?`
              );
            } else {
              essentialItems = ess?.essential_items ?? null;
              essentialItemsHash = ess?.essential_items_hash ?? null;
            }
          }

          cmItemStates = await computeCmItemStates(
            narrowContext,
            transcriptFormatted,
            station.management,
            gradingModel,
            station.management_split,
            /*
              Stored on the station, not the recording: the split belongs to
              the marksheet, and every candidate who sits this case while the
              marksheet says what it says now is scored against the same one.
            */
            async (split) => {
              const { error } = await admin
                .from("stations")
                .update({ management_split: split })
                .eq("number", recording.station_number);
              if (error) {
                console.warn(`[recordings/process] could not cache split: ${error.message}`);
              }
            },
            essentialItems,
            essentialItemsHash
          );
          if (cmItemStates?.start) {
            const s = cmItemStates.step ?? 0;
            console.log(
              `[recordings/process] CM band ${cmItemStates.band} by rule: essentials start ${cmItemStates.start}, coverage ${Math.round((cmItemStates.coverage ?? 0) * 100)}% ${s > 0 ? "steps up" : s < 0 ? "steps down" : "holds"}${cmItemStates.stepUpBlocked ? " (step up withheld, an essential was missed)" : ""}`
            );
          }
          if (!cmItemStates) {
            console.warn("[recordings/process] cm item breakdown returned nothing");
          }
        } catch (e) {
          console.warn(
            "[recordings/process] cm item breakdown failed:",
            e instanceof Error ? e.message : e
          );
        }
      }

      const baseline = {
        data_gathering: grades.data_gathering as SkillGrade,
        /*
          The chain's band, not the model's, whenever the chain produced one.

          Entering as baseline means everything downstream treats it exactly
          as it treated the model's grade: the skill adjustment modulates it,
          applyCaseRules measures its rules against it, and a floor or
          ceiling still overrides it. The chain decides, the examiner's rules
          still have the last word.

          The ?? is the whole fallback. No band, no change from before.
        */
        clinical_management: (cmItemStates?.band ??
          grades.clinical_management) as SkillGrade,
        relating_to_others: grades.relating_to_others as SkillGrade,
      };

      const adjusted =
        gradingSkills.length && skillAnswers.length
          ? applySkillAdjustment(baseline, skillAnswers, gradingSkills, skillConfig)
          : null;

      const skillAdjusted = adjusted?.final ?? baseline;

      // Last, and over the top of everything above it. The examiner who set the
      // station outranks both the model's own grade and the skill modulation,
      // which is what makes this layer authoritative rather than another nudge.
      const caseAnswers = Array.isArray(grades.case_checks) ? grades.case_checks : [];
      const caseOutcome = caseRules.length
        ? applyCaseRules(skillAdjusted, baseline, caseAnswers, caseRules)
        : null;
      const finalGrades = caseOutcome?.final ?? skillAdjusted;

      if (caseOutcome?.fired.length) {
        console.log(
          `[recordings/process] case rules fired: ${caseOutcome.fired
            .map((f) => `${f.name} (${f.domain} ${f.before}→${f.after})`)
            .join(", ")}`
        );
      }

      const skillCommentKey = (skill: string) => `skill:${skill}`;

      // Everything the candidate reads, so a fired rule cannot leave one part
      // of the report praising what another part condemns. Runs before the
      // quote check, so realigned text is checked like any other.
      const { fixed: aligned, tokens: alignTokens } = caseOutcome?.fired.length
        ? await alignReportToCaseRules(
            caseOutcome.fired,
            caseRules,
            {
              comment_data_gathering: caseOutcome.comments.data_gathering ?? grades.comment_data_gathering,
              comment_clinical_management:
                caseOutcome.comments.clinical_management ?? grades.comment_clinical_management,
              comment_relating_to_others:
                caseOutcome.comments.relating_to_others ?? grades.comment_relating_to_others,
              focus_for_next_time: grades.focus_for_next_time,
              ...Object.fromEntries(skillAnswers.map((a) => [skillCommentKey(a.skill), a.comment])),
            },
            gradingModel
          )
        : { fixed: {} as Record<string, string>, tokens: null };

      // Domain comments and skill comments go through the same check: a quote
      // is just as unwelcome in either, and both are read by the candidate.
      const { fixed: repaired, tokens: repairTokens } = await repairQuotedComments(
        {
          // A rule's replacement, then any realignment, take the place of the
          // model's own comment before the quote check runs, so the text that
          // reaches the candidate is the one that gets checked.
          comment_data_gathering:
            aligned.comment_data_gathering ??
            caseOutcome?.comments.data_gathering ??
            grades.comment_data_gathering,
          comment_clinical_management:
            aligned.comment_clinical_management ??
            caseOutcome?.comments.clinical_management ??
            grades.comment_clinical_management,
          comment_relating_to_others:
            aligned.comment_relating_to_others ??
            caseOutcome?.comments.relating_to_others ??
            grades.comment_relating_to_others,
          focus_for_next_time: aligned.focus_for_next_time ?? grades.focus_for_next_time,
          ...Object.fromEntries(
            skillAnswers.map((a) => [skillCommentKey(a.skill), aligned[skillCommentKey(a.skill)] ?? a.comment])
          ),
        },
        transcriptFormatted,
        gradingModel
      );

      // Latest wins: quote repair over realignment, realignment over the rule's
      // replacement, replacement over the model's own.
      const comments = {
        data_gathering:
          repaired.comment_data_gathering ??
          aligned.comment_data_gathering ??
          caseOutcome?.comments.data_gathering ??
          grades.comment_data_gathering,
        clinical_management:
          repaired.comment_clinical_management ??
          aligned.comment_clinical_management ??
          caseOutcome?.comments.clinical_management ??
          grades.comment_clinical_management,
        relating_to_others:
          repaired.comment_relating_to_others ??
          aligned.comment_relating_to_others ??
          caseOutcome?.comments.relating_to_others ??
          grades.comment_relating_to_others,
        focus: repaired.focus_for_next_time ?? aligned.focus_for_next_time ?? grades.focus_for_next_time,
      };

      const finalSkillAnswers: SkillAnswer[] = skillAnswers.map((a) => ({
        ...a,
        comment: repaired[skillCommentKey(a.skill)] ?? aligned[skillCommentKey(a.skill)] ?? a.comment,
      }));

      // Record Claude usage + cost. First grading call for a recording is
      // "grading"; any later call (a Retry AI run) is "retry".
      if (pricing) {
        const { count } = await admin
          .from("claude_usage")
          .select("id", { count: "exact", head: true })
          .eq("recording_id", recordingId)
          .eq("call_type", "grading");
        const callType = (count ?? 0) > 0 ? "retry" : "grading";
        const costUsd = claudeCostUsd(tokens, pricing);
        await admin.from("claude_usage").insert({
          recording_id: recordingId,
          call_type: callType,
          model: gradeModel,
          input_tokens: tokens.input_tokens,
          output_tokens: tokens.output_tokens,
          cache_creation_tokens: tokens.cache_creation_tokens,
          cache_read_tokens: tokens.cache_read_tokens,
          cost_usd: costUsd,
          cost_gbp: usdToGbp(costUsd, pricing),
          pricing_version_id: pricing.id,
        });

        // Billed separately so the cost of keeping a report consistent with an
        // examiner's ruling is visible rather than buried in the grading line.
        //
        // The error is checked because ignoring it hid this exact bug: a check
        // constraint predating these call types rejected the row, the ledger
        // quietly under-reported, and the only symptom was a missing line.
        if (alignTokens) {
          const alignUsd = claudeCostUsd(alignTokens, pricing);
          const { error: alignErr } = await admin.from("claude_usage").insert({
            recording_id: recordingId,
            call_type: "case_rule_align",
            model: gradingModel,
            input_tokens: alignTokens.input_tokens,
            output_tokens: alignTokens.output_tokens,
            cache_creation_tokens: alignTokens.cache_creation_tokens,
            cache_read_tokens: alignTokens.cache_read_tokens,
            cost_usd: alignUsd,
            cost_gbp: usdToGbp(alignUsd, pricing),
            pricing_version_id: pricing.id,
          });
          if (alignErr) console.error(`[recordings/process] could not bill alignment: ${alignErr.message}`);
        }

        // Billed separately so the cost of enforcing the no-quotes rule is
        // visible rather than buried in the grading line.
        if (repairTokens) {
          const repairUsd = claudeCostUsd(repairTokens, pricing);
          const { error: repairErr } = await admin.from("claude_usage").insert({
            recording_id: recordingId,
            call_type: "quote_repair",
            model: gradingModel,
            input_tokens: repairTokens.input_tokens,
            output_tokens: repairTokens.output_tokens,
            cache_creation_tokens: repairTokens.cache_creation_tokens,
            cache_read_tokens: repairTokens.cache_read_tokens,
            cost_usd: repairUsd,
            cost_gbp: usdToGbp(repairUsd, pricing),
            pricing_version_id: pricing.id,
          });
          if (repairErr) console.error(`[recordings/process] could not bill quote repair: ${repairErr.message}`);
        }
      }

      // Save transcript + grades to DB. Status lands on "ai_graded", not the
      // examiner queue — the candidate has to explicitly Submit for GP Review
      // (which is what actually consumes one of their 20 credits) to enter it.
      /*
        Where the GP is NOW, not where they were when this run started.

        The status below used to come from the snapshot taken at the top of
        the route, which on a slow grading run is minutes stale, and it asked
        only `gp_requested_at ? "pending_examiner" : "ai_graded"`. Two ways
        that went wrong: a review already in progress came back
        "pending_examiner", losing the fact a GP had written marks; and a row
        submitted through submitForReviewAction, which sets only
        submitted_for_review_at, came back "ai_graded" and left the GP tab
        for the AI pile. A GP can also save marks while grading is in flight.
      */
      const { data: gpNow } = await admin
        .from("station_recordings")
        .select("submitted_for_review_at, gp_requested_at, examiner_reviewed_at, sent_to_candidate_at, discarded_at")
        .eq("id", recordingId)
        .single<GpColumns>();

      const { error: gradeSaveErr } = await admin.from("station_recordings").update({
        transcript_formatted: transcriptFormatted,
        transcript_raw: transcriptRaw,
        // The grades shown on the report are post-adjustment.
        ai_data_gathering: finalGrades.data_gathering,
        ai_clinical_management: finalGrades.clinical_management,
        ai_relating_to_others: finalGrades.relating_to_others,
        // Cleaned on the way in, not on the way out, so the stored text and
        // the text the candidate reads are the same thing. See lib/prose.
        ai_comment_data_gathering: withoutEmDashes(comments.data_gathering),
        ai_comment_clinical_management: withoutEmDashes(comments.clinical_management),
        ai_comment_relating_to_others: withoutEmDashes(comments.relating_to_others),
        ai_focus_for_next_time: withoutEmDashes(comments.focus),
        ai_graded_at: new Date().toISOString(),
        // Straight into the examiner queue when the candidate chose "send to
        // a GP", since that decision already spent the review credit and the
        // AI pass was only ever the draft the examiner verifies.
        // Falls back to the snapshot only if that read failed, which is
        // still better than the old guess because the snapshot now carries
        // every GP column rather than just gp_requested_at.
        status: statusAfterGrading(gpNow ?? recording),
        // Null when skill grading is off, which is what keeps the report's
        // Skills Assessment section hidden for those recordings.
        skills_assessment: adjusted
          ? { skills: finalSkillAnswers, outcomes: adjusted.outcomes }
          : null,
        case_rules_fired: caseOutcome?.fired.length ? caseOutcome.fired : null,
        // Every rule considered, firing or not. The report still shows only
        // what fired; this is what makes "why did it not fire this time"
        // answerable instead of a shrug at a database with nothing in it.
        case_rules_checked: caseOutcome?.checked.length ? caseOutcome.checked : null,
        skills_graded_at: adjusted ? new Date().toISOString() : null,
        skills_framework_version: adjusted ? skillConfig.frameworkVersion : null,
        // What the model graded before the adjustment, so the layer's effect
        // stays measurable rather than folded invisibly into the final grade.
        ai_baseline_data_gathering: adjusted ? baseline.data_gathering : null,
        ai_baseline_clinical_management: adjusted ? baseline.clinical_management : null,
        ai_baseline_relating_to_others: adjusted ? baseline.relating_to_others : null,
        // Clear any failure recorded by a previous attempt.
        ai_error: null,
        ai_failed_at: null,
      }).eq("id", recordingId);

      // Same reasoning as the transcript write: supabase-js reports a refused
      // write by returning it, not by throwing, and an unread error here would
      // leave the row on "grading" forever while the grades it carries are
      // never written. Throw so it lands in the catch and the reason is
      // recorded on the row instead of vanishing.
      if (gradeSaveErr) throw new Error(`Could not save grades: ${gradeSaveErr.message}`);

      /*
        The breakdown is written on its own, AFTER the grades are safely
        saved, and its failure is swallowed.

        It was in the update above and that was wrong: a single failed write
        there throws, which rolls the whole run back and costs the candidate
        a grading that had already succeeded. A missing column on a
        deployment that landed before its migration would have done exactly
        that to every consultation. Separating it makes the deploy order
        stop mattering and makes the code honour what the comment above it
        claims — this feature cannot cost anyone their grade.
      */
      if (cmItemStates) {
        const { error: cmErr } = await admin
          .from("station_recordings")
          .update({ cm_item_states: cmItemStates })
          .eq("id", recordingId);
        if (cmErr) {
          console.warn(`[recordings/process] could not save cm breakdown: ${cmErr.message}`);
        }
      }

      /*
        Spend one AI review. This is the only place the meter moves, and it
        moves on success, so a run that failed costs the candidate nothing.

        Not when the candidate chose a GP, though. That decision already
        spent a GP review, and the status line a few lines up knows it:
        gp_requested_at is what routes the row to the examiner queue. The
        meter was never told, so one GP submission moved both. Premium sold
        300 AI reviews and 5 GP reviews and delivered 295; Intensive
        delivered 380 of 400 — while the modal said "not an AI review" and
        the terms said an AI review is spent only when AI review is chosen.

        The read no longer falls back to zero. "?? 0" meant a failed read
        wrote 1 into a lifetime counter, so one transient failure handed a
        candidate at 119 of 120 their whole allowance back. Leaving a
        grading uncounted costs us one grading; resetting the counter costs
        us every grading they had left.
      */
      if (!recording.gp_requested_at) {
        const { data: accessRow, error: meterReadErr } = await admin
          .from("user_access")
          .select("ai_uses_count")
          .eq("user_id", recording.doctor_user_id)
          .single<{ ai_uses_count: number }>();

        if (meterReadErr || !accessRow) {
          console.error(
            "[recordings/process] AI meter not read, grading left uncounted:",
            meterReadErr?.message ?? "no user_access row"
          );
        } else {
          // Compare-and-set, as the GP meter already does. Two gradings
          // finishing together used to both read N and both write N+1, so
          // one went free; now the loser matches no row and says so rather
          // than overwriting the winner.
          const { data: moved, error: meterErr } = await admin
            .from("user_access")
            .update({ ai_uses_count: accessRow.ai_uses_count + 1 })
            .eq("user_id", recording.doctor_user_id)
            .eq("ai_uses_count", accessRow.ai_uses_count)
            .select("ai_uses_count");

          if (meterErr) {
            console.error("[recordings/process] AI meter refused:", meterErr.message);
          } else if (!moved?.length) {
            console.error(
              "[recordings/process] AI meter raced, grading left uncounted for",
              recording.doctor_user_id
            );
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Processing failed";
      console.error("[recordings/process]", msg);
      /*
        Don't leave it stuck, and don't lie about what happened.

        This set "ai_graded" whatever stage had failed, which was true enough
        when grading was the only half there was. Under the two-stage model a
        transcribe failure means nothing was graded and no allowance was
        spent, so calling it graded tells the candidate they have used
        something they have not, and hides a silent take behind a status that
        reads like success.

        A failed transcribe goes to "failed"; a failed grade still rolls back
        to "ai_graded" so the candidate can submit for GP review with no AI
        pre-assessment to show. The reason is persisted either way: console
        logs are per-deployment and short-lived, so without this a failed run
        is indistinguishable from a successful one after the fact.
      */
      await admin
        .from("station_recordings")
        .update({
          /*
            A failure must not also be a disappearance. If a GP is waiting on
            this consultation it goes back to where they left it; ai_error is
            still written either way, so nothing is hidden, and the examiner
            can retry it from the queue rather than hunting for a row that
            has dropped out of every list.
          */
          status: gpRequested(recording)
            ? statusAfterGrading(recording)
            : stage === "transcribe"
            ? "failed"
            : "ai_graded",
          ai_error: msg.slice(0, 2000),
          ai_failed_at: new Date().toISOString(),
        })
        .eq("id", recordingId);
    } finally {
      // Record Daily live-audio usage (group consultations only) and build the
      // immutable cost ledger — runs even if grading failed, since Deepgram and
      // Daily costs were still incurred.
      try {
        const usage = await getMeetingUsage(`sca-${recordingId}`);
        if (usage && usage.hasData && pricing) {
          // Rooms are always created audio-only, so they bill at the audio rate.
          const mode = "audio" as const;
          const costUsd = dailyCostUsd(usage.participantMinutes, mode, pricing) ?? 0;
          await admin.from("daily_usage").upsert(
            {
              recording_id: recordingId,
              participant_minutes: usage.participantMinutes,
              room_duration_s: usage.roomDurationSeconds,
              max_participants: usage.maxParticipants,
              billing_mode: mode,
              cost_usd: costUsd,
              cost_gbp: usdToGbp(costUsd, pricing),
              pricing_version_id: pricing.id,
            },
            { onConflict: "recording_id" }
          );
        }
      } catch (e) {
        console.error("[recordings/process] Daily usage capture failed:", e);
      }

      await buildConsultationLedger(admin, recordingId);
    }
  });

  return NextResponse.json({ ok: true, accepted: true });
}
