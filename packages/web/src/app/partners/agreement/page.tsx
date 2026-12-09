import Link from "next/link";

export const metadata = { title: "Channel Partner Agreement | Influence TV Network" };

// Keep in step with AGREEMENT_VERSION in packages/api/src/services/channelOnboarding.ts.
const VERSION = "2026-12";

export default function ChannelAgreementPage() {
  return (
    <div className="bg-itv-bg px-5 py-12">
      <article className="mx-auto max-w-3xl text-[15px] leading-relaxed text-itv-muted [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_h2]:mt-8 [&_h2]:text-[18px] [&_h2]:font-black [&_h2]:text-itv-text [&_li]:mt-1">
        <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-accent">Partners</p>
        <h1 className="mt-2 font-display text-[28px] font-black text-itv-text">Channel Partner Agreement</h1>
        <p className="text-[12px] text-itv-faint">Version {VERSION}</p>

        <p>
          This agreement is between Influence TV Network (&ldquo;the network&rdquo;) and the person or organization
          that runs a channel on it (&ldquo;the channel&rdquo;). By accepting it in your studio, you agree to these terms
          for your channel.
        </p>

        <h2>1. Your content</h2>
        <ul>
          <li>You keep ownership of everything you upload or stream.</li>
          <li>
            You confirm you have the rights to everything on your channel, including music, footage and other
            people&rsquo;s appearances, and to any YouTube videos you add.
          </li>
          <li>
            You let the network stream, show, promote and place ads around your content on the Influence TV website,
            TV apps and phone apps, and use clips and art to promote your channel, for as long as it&rsquo;s on the
            network.
          </li>
          <li>Content must follow the network&rsquo;s content rules and the law. The network may remove anything that doesn&rsquo;t.</li>
        </ul>

        <h2>2. Plans and billing</h2>
        <ul>
          <li>Partner is free. Channel Pro and Channel Plus are billed monthly by card until you cancel.</li>
          <li>You can change or cancel your plan any time from your studio. A cancelled plan runs to the end of the month already paid.</li>
          <li>
            If a payment fails and isn&rsquo;t fixed within 7 days, the channel moves to the free plan or is suspended,
            depending on the network&rsquo;s rule at the time. Paying the bill restores it.
          </li>
        </ul>

        <h2>3. Ad money and payouts</h2>
        <ul>
          <li>Channels on a paid plan keep 50% of the ad money earned on their channel; Partner channels keep 40%.</li>
          <li>Your share is counted once the advertiser has paid, and is paid monthly to the payout account you connect, once it reaches $25.</li>
          <li>Refunds or chargebacks on ad money already paid out may be taken from later payouts.</li>
          <li>You&rsquo;re responsible for your own taxes. Stripe may collect your tax details and issue tax forms.</li>
        </ul>

        <h2>4. Suspension and ending</h2>
        <ul>
          <li>
            The network may suspend a channel for non-payment, content or rule violations, or to protect viewers or
            the network. A suspended channel is hidden, its ads stop, payouts are held and its studio is read-only.
          </li>
          <li>You can appeal a suspension by replying to the email that tells you about it.</li>
          <li>Either side can end this agreement with 30 days&rsquo; notice. Money owed to you up to that point is still paid.</li>
        </ul>

        <h2>5. Other</h2>
        <ul>
          <li>The network can update this agreement. You&rsquo;ll be asked to accept a new version in your studio.</li>
          <li>Questions: reply to any email from the network.</li>
        </ul>

        <p className="mt-10 text-[13px]">
          <Link href="/partners" className="text-itv-accent">Back to Partners</Link>
        </p>
      </article>
    </div>
  );
}
