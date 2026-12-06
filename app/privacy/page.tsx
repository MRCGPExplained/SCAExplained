import { ContentPage, H2, H3, P, UL, LI, Divider } from "@/app/components/ContentPage";

export const metadata = {
  title: "Privacy Policy, SCA Focus",
  description: "How SCA Focus collects, uses, and protects your personal data.",
};

export default function PrivacyPage() {
  return (
    <ContentPage
      title="Privacy Policy"
      subtitle="Last updated: 6 December 2026"
    >
      <P>
        This policy explains what personal data SCA Focus collects, why,
        how it is used, and your rights under UK data protection law (UK GDPR
        and the Data Protection Act 2018).
      </P>

      <H2>Who we are</H2>
      <P>
        SCA Focus is the data controller for the personal data described in
        this policy. If you have any questions, you can contact us at{" "}
        <a
          href="mailto:mrcgpexplained@outlook.com"
          className="font-semibold no-underline border-b-2" style={{ color: "#333333", borderColor: "rgba(246,212,75,0.60)" }}
        >
          mrcgpexplained@outlook.com
        </a>
        .
      </P>

      <Divider />
      <H2>What data we collect and why</H2>

      <H3>Booking data</H3>
      <P>
        When you book a place at a webinar or SCA Intensive, we collect your
        name and email address. We use this to:
      </P>
      <UL>
        <LI>Confirm your booking and send you the Zoom joining link.</LI>
        <LI>Contact you about your booking if anything changes.</LI>
      </UL>
      <P>
        The lawful basis for this processing is <strong>contract performance</strong>:{" "}
        we need your details to provide the service you&apos;ve booked.
      </P>

      <H3>Payment data</H3>
      <P>
        Payments for the SCA Intensive are processed by{" "}
        <strong>Stripe</strong>. We never receive or store your card number,
        CVV, or other sensitive payment details. These go directly to Stripe
        and are subject to their own privacy policy. We do store a Stripe
        checkout session reference alongside your booking record, so we can
        confirm payment status.
      </P>

      <H3>Technical data</H3>
      <P>
        Our hosting infrastructure (Vercel) and database (Supabase) may log
        standard server access data such as IP addresses and request timestamps
        for security and operational purposes. We do not use this data to
        profile or track individual users.
      </P>

      <H3>Cookies and storage on your device</H3>
      <P>
        This site does not use advertising, analytics, or tracking cookies. The
        only cookies we set are the ones the site needs in order to work: your
        login session, and session state during the checkout flow.
      </P>
      <P>
        We also keep small amounts of information in your browser&apos;s own
        storage so the site can remember where you were, such as the case you
        last opened, which tab you had open on it, and whether you are in a
        study room. None of it is used to profile or track you, none of it is
        shared with anyone, and you can clear all of it at any time from your
        browser&apos;s site-data settings. No consent banner is required for
        storage that is strictly necessary to provide the service you have
        asked us for.
      </P>

      <H3>Your consultation audio while it is being recorded</H3>
      <P>
        While you record a practice consultation, your browser keeps the audio
        from your own microphone on your own device as it is captured. This is
        what lets a recording survive a tab that closes, a laptop that sleeps,
        or a connection that drops part-way through the upload. Without it, a
        consultation interrupted at the wrong moment is simply lost. You can
        turn it off next to the study group panel on any case page.
      </P>
      <P>
        That copy holds your own microphone only. It is stored under a random
        reference with no name or email address attached, and it is never sent
        anywhere unless you choose to send it to us.
      </P>
      <P>
        Your browser deletes it as soon as we have confirmed the recording
        reached us, and immediately if you discard it or switch the backup off.
        If an upload never completes, the next time you open the site it offers
        you the copy and removes it as soon as you save or discard it, and in
        any case it is not kept more than 24 hours after the consultation. Because it sits on your device rather than ours, we
        cannot reach it to remove it for you, and we cannot remove it from a
        browser you never open again. You can remove it yourself at any time by
        clearing this site&apos;s data in your browser settings.
      </P>

      <Divider />
      <H2>How long we keep your data</H2>
      <P>
        We keep booking records (name, email, payment reference, booking status)
        for up to two years from the date of the session, after which they are
        deleted. We may retain anonymised booking counts for longer for our own
        internal records (e.g. how many sessions we have run).
      </P>
      <P>
        Audio recordings of your practice consultations, and any spoken feedback
        a GP reviewer records on them, are kept on our systems while your access
        is live and for three months after it ends, after which they are
        permanently deleted. Unless you choose to discard a consultation, in
        which case its audio is deleted straight away, nothing we hold is
        deleted less than three months after it was recorded. The only other
        copy is the short-lived one your own browser holds while a recording is
        being made and uploaded, described above. We keep the
        transcript, the AI assessment and your reviewer&apos;s written feedback
        for up to two years from the date of submission, so your reports remain
        readable after the audio itself has gone.
      </P>

      <Divider />
      <H2>Who we share your data with</H2>
      <P>
        We share data only to the extent necessary to provide the service:
      </P>
      <UL>
        <LI>
          <strong>Stripe</strong>: to process your payment. Stripe processes
          payment data as an independent data controller under their own terms.
        </LI>
        <LI>
          <strong>Resend</strong>: to send transactional emails (booking
          confirmations). Your email address is passed to Resend solely to
          deliver your confirmation.
        </LI>
        <LI>
          <strong>Supabase / Vercel</strong>: infrastructure providers that
          host the database and website. These act as data processors on our
          behalf and are contractually bound to appropriate data protection
          standards.
        </LI>
        <LI>
          <strong>Zoom</strong>: you join sessions via a Zoom link. Zoom
          processes data about session participants under their own terms. We
          do not share your personal data with Zoom; your name and email are
          not transmitted to Zoom by us.
        </LI>
        <LI>
          <strong>Daily.co</strong>: carries the live voice call between the two
          of you while a practice consultation is running, so that you can hear
          each other. It is not the copy we keep; the recording is made in your
          own browser and uploaded to us separately.
        </LI>
        <LI>
          <strong>Deepgram</strong>: turns the audio of your practice
          consultations, and a GP reviewer&apos;s spoken feedback, into a
          transcript. The audio itself is sent to Deepgram for this purpose.
          (Some test features use <strong>ElevenLabs</strong> for the same
          purpose.)
        </LI>
        <LI>
          <strong>Anthropic</strong>: produces the AI assessment of your
          consultation. The transcript is sent to Anthropic for this purpose.
          The audio is not.
        </LI>
        <LI>
          <strong>Bunny</strong>: delivers the course and model-consultation
          videos you watch. Your browser contacts Bunny directly to stream
          them, so Bunny sees your IP address.
        </LI>
      </UL>
      <P>
        We do not sell, rent, or share your personal data with third parties
        for marketing purposes.
      </P>

      <Divider />
      <H2>Your rights</H2>
      <P>Under UK GDPR you have the right to:</P>
      <UL>
        <LI>
          <strong>Access</strong>: request a copy of the personal data we hold
          about you.
        </LI>
        <LI>
          <strong>Rectification</strong>: ask us to correct inaccurate data.
        </LI>
        <LI>
          <strong>Erasure</strong>: ask us to delete your data, where we have
          no overriding legal obligation to retain it. We can delete everything
          on our systems. Anything your own browser is holding sits on your
          device rather than ours, so we cannot reach it for you &mdash; you can
          clear it yourself at any time from your browser&apos;s site-data
          settings.
        </LI>
        <LI>
          <strong>Restriction</strong>: ask us to limit how we process your
          data in certain circumstances.
        </LI>
        <LI>
          <strong>Portability</strong>: receive your data in a structured,
          machine-readable format.
        </LI>
        <LI>
          <strong>Object</strong>: object to processing based on legitimate
          interests. (We do not rely on legitimate interests as a basis for any
          processing described in this policy.)
        </LI>
      </UL>
      <P>
        To exercise any of these rights, email us at{" "}
        <a
          href="mailto:mrcgpexplained@outlook.com"
          className="font-semibold no-underline border-b-2" style={{ color: "#333333", borderColor: "rgba(246,212,75,0.60)" }}
        >
          mrcgpexplained@outlook.com
        </a>
        . We will respond within one month. We will not charge a fee for
        reasonable requests.
      </P>

      <Divider />
      <H2>Complaints</H2>
      <P>
        If you are unhappy with how we have handled your data, you have the
        right to lodge a complaint with the UK&apos;s supervisory authority, the
        Information Commissioner&apos;s Office (ICO), at{" "}
        <a
          href="https://ico.org.uk/make-a-complaint"
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold no-underline border-b-2" style={{ color: "#333333", borderColor: "rgba(246,212,75,0.60)" }}
        >
          ico.org.uk/make-a-complaint
        </a>
        . We would, however, appreciate the opportunity to address your concern
        directly first.
      </P>

      <Divider />
      <H2>Changes to this policy</H2>
      <P>
        If we make material changes to this policy, we will update the date at
        the top of this page. We recommend checking back periodically.
      </P>
    </ContentPage>
  );
}
