import type { Metadata } from "next";
import { LEGAL, LegalPage } from "@/components/layout/LegalPage";

export const metadata: Metadata = { title: "Privacy Policy | Influence TV Network" };

export default function PrivacyPage() {
  const mail = <a href={`mailto:${LEGAL.contactEmail}`}>{LEGAL.contactEmail}</a>;
  return (
    <LegalPage
      title="Privacy Policy"
      intro={`This explains what ${LEGAL.service} collects when you use the website and apps, why, and the choices you have.`}
    >
      <section>
        <h2>What we collect</h2>
        <ul>
          <li><strong>Account details</strong> you give us: name, email address and password (stored only in scrambled form). If you sign in with Google, we receive your name, email and profile picture from Google.</li>
          <li><strong>Viewing activity:</strong> what you watch, when, for how long, and on which channel, so we can resume playback, count views and report to channels and advertisers in totals.</li>
          <li><strong>Device and connection data:</strong> device type, app version, browser, IP address and approximate location derived from it, and error reports.</li>
          <li><strong>Purchases:</strong> what you bought and when. Card details go straight to our payment processor; we see only the card type and last four digits.</li>
          <li><strong>What you post:</strong> comments, chat messages and anything you upload if you run a channel.</li>
          <li><strong>Messages to us:</strong> emails and support requests.</li>
        </ul>
      </section>
      <section>
        <h2>How we use it</h2>
        <ul>
          <li>to run the service: sign you in, play video, remember your place, and link a TV to your account;</li>
          <li>to keep it working and safe: fix problems, prevent abuse and fraud;</li>
          <li>to measure audience and show advertising, including counting how many viewers saw an ad;</li>
          <li>to send service emails such as sign-up confirmation and password resets, and news about the network if you agreed to it;</li>
          <li>to process payments and meet legal and tax duties.</li>
        </ul>
      </section>
      <section>
        <h2>YouTube</h2>
        <p>Some videos play through YouTube&rsquo;s embedded player, and we use YouTube API Services to list them. When you watch those videos, YouTube and Google collect information directly, under the <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google Privacy Policy</a>. By using those features you also agree to the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube Terms of Service</a>.</p>
      </section>
      <section>
        <h2>Transit TV app</h2>
        <p>Transit TV (gettransittv.com and the Transit TV phone apps) uses this same account and this policy. In addition to the above:</p>
        <ul>
          <li><strong>Coins and the Transit Pass</strong> bought in the app are paid through Apple or Google, which handle your payment details. We receive a record of the purchase (product, date, store transaction ID) through our purchase provider, RevenueCat, so your coins and pass follow you to every device.</li>
          <li><strong>Ads:</strong> the app can show short ads, including ads you choose to watch to unlock an episode. These are served by Google AdMob, which may use your device&rsquo;s advertising identifier and approximate location to choose and measure ads, under the <a href="https://policies.google.com/technologies/ads" target="_blank" rel="noreferrer">Google advertising policy</a>. You can reset or limit that identifier in your phone&rsquo;s settings. On iPhone we ask before allowing tracking.</li>
          <li>We keep your coin balance, unlocked episodes and watch progress with your account.</li>
        </ul>
      </section>
      <section>
        <h2>Who we share it with</h2>
        <ul>
          <li><strong>Service providers</strong> that work for us: hosting and storage, video delivery, email delivery, payment and in-app purchase processing (including Apple, Google and RevenueCat), and ad serving (Google AdMob, in the Transit TV app).</li>
          <li><strong>Channels and advertisers</strong> receive audience numbers in totals, not information that identifies you.</li>
          <li><strong>Authorities</strong>, when the law requires it or to protect people and the service.</li>
          <li>A buyer or successor if the service is sold or merged, under this policy.</li>
        </ul>
        <p>We do not sell your personal information.</p>
      </section>
      <section>
        <h2>Cookies and similar storage</h2>
        <p>We use a small number of cookies and local storage entries to keep you signed in, remember settings and playback position, and measure usage. Embedded players such as YouTube set their own. You can clear or block cookies in your browser; signing in will not work without them.</p>
      </section>
      <section>
        <h2>How long we keep it</h2>
        <p>Account details are kept while your account is open. Viewing and device records are kept for up to 24 months, then deleted or turned into totals. Payment records are kept as long as tax and accounting law requires.</p>
      </section>
      <section>
        <h2>Your choices</h2>
        <ul>
          <li>See and change your details in your account.</li>
          <li>Ask for a copy of your information, a correction, or deletion of your account by emailing {mail}. We answer within 30 days.</li>
          <li>Unsubscribe from news emails using the link in any of them.</li>
          <li>Depending on where you live, you may have further rights, such as objecting to certain uses or complaining to a regulator.</li>
        </ul>
      </section>
      <section>
        <h2>Children</h2>
        <p>The service is not directed to children under 13, and we do not knowingly collect personal information from them. If you believe a child has given us information, email {mail} and we will delete it.</p>
      </section>
      <section>
        <h2>Security</h2>
        <p>We use encryption in transit, restricted access and other reasonable measures. No online service can promise perfect security, so please use a strong, unique password.</p>
      </section>
      <section>
        <h2>Changes</h2>
        <p>We will post updates here and change the date at the top. If a change is significant we will give notice on the service or by email.</p>
      </section>
      <section>
        <h2>Contact</h2>
        <p>{LEGAL.operator}, {mail}.</p>
      </section>
    </LegalPage>
  );
}
