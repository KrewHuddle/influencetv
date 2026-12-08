import type { Metadata } from "next";
import Link from "next/link";
import { LEGAL, LegalPage } from "@/components/layout/LegalPage";

export const metadata: Metadata = { title: "Terms of Service | Influence TV Network" };

export default function TermsPage() {
  const mail = <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>;
  return (
    <LegalPage
      title="Terms of Service"
      intro={`These terms cover your use of ${LEGAL.service}: the website, the TV apps and the mobile apps. By watching or creating an account you agree to them. If you don't agree, please don't use the service.`}
    >
      <section>
        <h2>1. The service</h2>
        <p>{LEGAL.service} offers live channels and on-demand video. Most of it is free to watch and supported by advertising. Some features need an account, and some may need a paid plan.</p>
        <p>We may add, change or remove channels, shows and features at any time, and the schedule can change without notice.</p>
      </section>
      <section>
        <h2>2. Your account</h2>
        <ul>
          <li>You must be at least 13 years old to create an account, and old enough to form a contract where you live to buy anything.</li>
          <li>Give accurate information and keep your password to yourself. You are responsible for what happens under your account.</li>
          <li>Tell us right away at {mail} if you think someone else is using your account.</li>
        </ul>
      </section>
      <section>
        <h2>3. Acceptable use</h2>
        <p>You agree not to:</p>
        <ul>
          <li>copy, record, re-stream, sell or redistribute video from the service without written permission;</li>
          <li>get around ads, paywalls, regional limits or other technical controls;</li>
          <li>use bots or scrapers, or interfere with how the service runs;</li>
          <li>harass others, post unlawful material, or impersonate anyone in comments, chat or community areas;</li>
          <li>use the service for anything illegal.</li>
        </ul>
      </section>
      <section>
        <h2>4. Content on the network</h2>
        <p>Shows, channel names, logos and artwork belong to {LEGAL.operator}, its channel partners or their licensors. You get a personal, non-commercial right to watch them through the service, and nothing more.</p>
        <p>Some videos play through YouTube&rsquo;s embedded player. When you watch those, you are also agreeing to the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube Terms of Service</a>.</p>
      </section>
      <section>
        <h2>5. Channels and creators</h2>
        <p>If you run a channel or upload video, you confirm that you own it or have the rights to stream it, including music, images and anyone who appears in it. You keep ownership, and you give {LEGAL.operator} a non-exclusive licence to host, encode, schedule, promote and stream it on the network and its apps while it is on the service.</p>
        <p>We can remove content or suspend a channel that breaks these terms or the law.</p>
      </section>
      <section>
        <h2>6. Paid plans and purchases</h2>
        <ul>
          <li>Prices are shown before you pay. Payments are handled by our payment processor; we do not store your full card number.</li>
          <li>Subscriptions renew automatically each period until you cancel. You can cancel any time in your account, and access continues to the end of the period you paid for.</li>
          <li>Unless the law requires otherwise, payments are not refundable for a period that has already started.</li>
        </ul>
      </section>
      <section>
        <h2>7. Advertising</h2>
        <p>The service shows ads, including during live channels and on-demand video. Advertisers are responsible for their own ads and offers.</p>
      </section>
      <section>
        <h2>8. Copyright complaints</h2>
        <p>If you believe something on the service infringes your copyright, email {mail} with: the work you own, where the material appears on our service, your contact details, a statement that you believe in good faith the use is not authorised, a statement under penalty of perjury that your notice is accurate and that you are the owner or act for the owner, and your signature. We remove infringing material and close the accounts of repeat infringers.</p>
      </section>
      <section>
        <h2>9. Ending your use</h2>
        <p>You can stop using the service or delete your account at any time. We can suspend or end access for anyone who breaks these terms or puts the service or other people at risk.</p>
      </section>
      <section>
        <h2>10. No warranty</h2>
        <p>The service is provided &ldquo;as is&rdquo; and &ldquo;as available.&rdquo; We do not promise that it will be uninterrupted or error-free, or that any particular show will stay available. Views expressed in programs are those of the people in them.</p>
      </section>
      <section>
        <h2>11. Limit of liability</h2>
        <p>To the fullest extent the law allows, {LEGAL.operator} is not liable for indirect, incidental or consequential losses, and its total liability for any claim about the service is limited to the amount you paid us in the twelve months before the claim, or fifty US dollars if greater.</p>
      </section>
      <section>
        <h2>12. Changes to these terms</h2>
        <p>We may update these terms. If a change is significant we will post a notice on the service or email account holders before it takes effect. Continuing to use the service after that means you accept the new terms.</p>
      </section>
      <section>
        <h2>13. Contact</h2>
        <p>Questions about these terms: {mail}. How we handle your information is covered in the <Link href="/privacy">Privacy Policy</Link>.</p>
      </section>
    </LegalPage>
  );
}
