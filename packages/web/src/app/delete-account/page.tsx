import type { Metadata } from "next";
import { LEGAL, LegalPage } from "@/components/layout/LegalPage";
import { DeleteAccountForm } from "./DeleteAccountForm";

export const metadata: Metadata = { title: "Delete your account | Influence TV Network" };

// The web address Google Play and the App Store ask for: how to close an
// account without the app installed.
export default function DeleteAccountPage() {
  const mail = <a href={`mailto:${LEGAL.contactEmail}?subject=Delete%20my%20account`}>{LEGAL.contactEmail}</a>;
  return (
    <LegalPage
      title="Delete your account"
      intro={`You can close your ${LEGAL.service} account here, in the phone app (Account → Delete account), or by emailing us.`}
    >
      <section>
        <h2>Close it now</h2>
        <DeleteAccountForm />
      </section>
      <section>
        <h2>What is deleted</h2>
        <ul>
          <li>Your sign-in, name, email address, username, profile picture and password, right away.</li>
          <li>Your sessions on every device, so you are signed out everywhere.</li>
          <li>The link between your account and this device&rsquo;s notifications.</li>
        </ul>
      </section>
      <section>
        <h2>What is kept</h2>
        <ul>
          <li>Orders and payments, under the closed account, for as long as tax and accounting law requires (usually up to 7 years).</li>
          <li>Comments and chat messages you posted, shown as &ldquo;Deleted user&rdquo;. Email us if you want them removed too.</li>
        </ul>
        <p>If you own a channel, hand it to someone else first or email us so the channel isn&rsquo;t left without an owner.</p>
      </section>
      <section>
        <h2>Can&rsquo;t sign in?</h2>
        <p>Email {mail} from the address on your account and we&rsquo;ll close it within 30 days.</p>
      </section>
    </LegalPage>
  );
}
