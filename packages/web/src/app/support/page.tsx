import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL, LegalPage } from "@/components/layout/LegalPage";

export const metadata: Metadata = { title: "Help & support | Influence TV Network" };

export default function SupportPage() {
  const mail = <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>;
  return (
    <LegalPage
      title="Help & support"
      intro={`Questions about ${LEGAL.service} on the web, phone, Fire TV or another TV? Email ${LEGAL.contactEmail} and we'll get back to you within two business days.`}
    >
      <section>
        <h2>Common questions</h2>
        <ul>
          <li><strong>A video won&rsquo;t play.</strong> Check your connection and update the app. Some titles play through YouTube&rsquo;s player and need YouTube to be reachable on your network.</li>
          <li><strong>I forgot my password.</strong> Use <Link href="/forgot-password">Reset password</Link>.</li>
          <li><strong>I&rsquo;m not getting notifications.</strong> In the phone app go to Account → Notifications, then check your phone&rsquo;s settings allow them for Influence TV.</li>
          <li><strong>Something I bought hasn&rsquo;t arrived.</strong> Email us with your order email and we&rsquo;ll chase it.</li>
          <li><strong>I want my content on Influence TV.</strong> See <Link href="/get-on-influence">Get on Influence TV</Link>: send in a film, show or series, or start your own channel.</li>
          <li><strong>Delete my account.</strong> <Link href="/delete-account">Delete your account</Link>.</li>
        </ul>
      </section>
      <section>
        <h2>Contact</h2>
        <p>Email {mail}.</p>
      </section>
    </LegalPage>
  );
}
