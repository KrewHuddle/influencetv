import Link from "next/link";
import { CARRIAGE_VERSION } from "@/lib/agreements";

export const metadata = {
  title: "Carriage Agreement | Influence TV Network",
  description: "The non-exclusive carriage agreement for channels and creators on Influence TV.",
};

const PROSE =
  "mx-auto max-w-3xl text-[15px] leading-relaxed text-itv-muted [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_h2]:mt-9 [&_h2]:text-[18px] [&_h2]:font-black [&_h2]:text-itv-text [&_li]:mt-1.5 [&_strong]:text-itv-text";

export default function CarriageAgreementPage() {
  return (
    <div className="bg-itv-bg px-5 py-12">
      <article className={PROSE}>
        <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-accent">Influence TV Network</p>
        <h1 className="mt-2 font-display text-[30px] font-black text-itv-text">Non-Exclusive Carriage Agreement</h1>
        <p className="text-[12px] text-itv-faint">Version {CARRIAGE_VERSION}</p>

        <p>
          This agreement is between Guru Boxz Technologies, operating Influence TV Network (&ldquo;the network&rdquo;), and the
          person or organization that provides content to it (&ldquo;the provider&rdquo;). It covers:
        </p>
        <ul>
          <li>channels on the network,</li>
          <li>films, shows and series sent in through <Link href="/submit" className="text-itv-accent">Submit your content</Link>, and</li>
          <li>white-label customers, for content the network carries.</li>
        </ul>
        <p>
          The provider accepts it by typing their name and ticking the boxes during onboarding. The{" "}
          <Link href="/content-standards" className="text-itv-accent">Morality &amp; Content Standards</Link> are part of
          this agreement.
        </p>

        <h2>1. Non-exclusive carriage</h2>
        <ul>
          <li>
            The provider gives the network a <strong>non-exclusive</strong>, worldwide license, for as long as this
            agreement lasts, to carry the content. Carrying it means:
            <ul>
              <li>streaming it live and on demand,</li>
              <li>scheduling it on the network&rsquo;s channels, and</li>
              <li>showing it on the Influence TV website, TV apps (Fire TV, Roku and others) and phone apps, including Transit TV.</li>
            </ul>
          </li>
          <li>
            <strong>The provider keeps every other right.</strong> The provider can show, sell or license the same
            content anywhere else, at the same time, with no restriction from the network.
          </li>
          <li>
            The network may make the copies, formats and versions needed to carry the content. This includes
            streaming formats, captions, ratings and ad breaks.
          </li>
          <li>
            The network may use the title, art, short clips, stills and the provider&rsquo;s name to promote the content
            and the network.
          </li>
          <li>The network doesn&rsquo;t charge the provider to carry approved content. Channel plans in section 6 are optional.</li>
        </ul>

        <h2>2. Ownership and promises</h2>
        <ul>
          <li>The provider keeps ownership of its content.</li>
          <li>
            The provider confirms that it owns or has permission for everything in the content: music, footage, art,
            logos, and the appearance of every person in it. The same goes for any YouTube video it adds.
          </li>
          <li>The provider confirms the content doesn&rsquo;t break anyone else&rsquo;s rights or the law.</li>
          <li>
            The provider will cover the network&rsquo;s reasonable costs if a third party brings a claim because one of
            these promises wasn&rsquo;t true.
          </li>
        </ul>

        <h2>3. Morality and content standards</h2>
        <ul>
          <li>All content must meet the <Link href="/content-standards" className="text-itv-accent">Morality &amp; Content Standards</Link>.</li>
          <li>
            <strong>
              Content may not include sex, nudity or violence, or any other destructive behavior or lifestyle, that
              glorifies or promotes that behavior or lifestyle, unless it serves a clear purpose that ends in a lesson
              or teaching.
            </strong>
          </li>
          <li>Explicit sexual content and nudity are never allowed, whatever the purpose.</li>
          <li>The same standards apply to ads, thumbnails, titles and descriptions the provider supplies.</li>
          <li>
            The network may also act on the provider&rsquo;s public conduct, as set out in the standards. This covers
            conduct that brings serious disrepute on the network or works against its mission.
          </li>
        </ul>

        <h2>4. Review and programming</h2>
        <ul>
          <li>Content isn&rsquo;t public until the network approves it.</li>
          <li>
            The network decides whether, when and where content airs: which channel, time slot, row or market. It
            isn&rsquo;t required to carry or schedule any particular title.
          </li>
          <li>
            Channels schedule their own channel inside these rules. The network may change a schedule that breaks
            them.
          </li>
          <li>The provider delivers finished content: final edits rather than raw footage, with an honest content rating.</li>
        </ul>

        <h2>5. Ad money</h2>
        <ul>
          <li>The network sells and places ads and sponsorships around carried content.</li>
          <li>
            The provider earns a share of the net ad revenue the network collects from ads shown with its content:
            <ul>
              <li><strong>50%</strong> for channels on a paid plan,</li>
              <li><strong>40%</strong> for Partner (free) channels and submitted content.</li>
            </ul>
          </li>
          <li>
            Shares are counted once the advertiser has paid. They are paid monthly to the payout account the provider
            connects, once the balance reaches $25.
          </li>
          <li>Refunds or chargebacks on ad money already paid out may be taken from later payouts.</li>
          <li>The provider is responsible for its own taxes. Stripe may collect tax details and issue tax forms.</li>
        </ul>

        <h2>6. Channel plans and billing (channels only)</h2>
        <ul>
          <li>Partner is free. Channel Pro and Channel Plus are billed monthly by card until cancelled.</li>
          <li>Plans can be changed or cancelled any time in the studio. A cancelled plan runs to the end of the month already paid.</li>
          <li>
            If a payment fails and isn&rsquo;t fixed within 7 days, the channel moves to the free plan or is suspended,
            depending on the network&rsquo;s rule at the time. Paying the bill restores it.
          </li>
        </ul>

        <h2>7. Removal, suspension and ending</h2>
        <ul>
          <li>
            The provider can ask for any content to be taken down at any time. It comes down within 30 days, and
            usually much sooner.
          </li>
          <li>
            The network may remove content, or suspend a channel or creator, for any of these:
            <ul>
              <li>a breach of this agreement or the content standards,</li>
              <li>a rights claim,</li>
              <li>non-payment,</li>
              <li>to protect viewers or the network.</li>
            </ul>
          </li>
          <li>
            While a channel is suspended:
            <ul>
              <li>it is hidden and its ads stop,</li>
              <li>its payouts are held,</li>
              <li>its studio becomes read-only.</li>
            </ul>
          </li>
          <li>
            Either side can end this agreement with 30 days&rsquo; written notice, by email. The network may end it at
            once for a serious breach of the content standards.
          </li>
          <li>
            Ad money earned up to the end is still paid. The one exception is money from content removed for a serious
            violation, which may be withheld.
          </li>
          <li>Decisions can be appealed by replying to the email that announces them.</li>
        </ul>

        <h2>8. Limits</h2>
        <ul>
          <li>The network provides the service as is. It doesn&rsquo;t promise any number of viewers or any amount of ad money.</li>
          <li>
            Neither side is responsible for the other&rsquo;s indirect losses, such as lost profits, except for breaches
            of section 2.
          </li>
          <li>
            The network&rsquo;s total responsibility under this agreement is limited to the ad money owed to the provider
            for the previous 12 months.
          </li>
        </ul>

        <h2>9. General</h2>
        <ul>
          <li>This agreement is governed by the laws of North Carolina.</li>
          <li>The network may update this agreement. Providers are asked to accept a new version before it applies to them.</li>
          <li>The provider&rsquo;s typed name and acceptance, with the date and time, are kept as its signature.</li>
          <li>Questions: reply to any email from the network.</li>
        </ul>

        <p className="mt-10 text-[13px]">
          <Link href="/get-on-influence" className="text-itv-accent">Get your content on Influence TV</Link>
        </p>
      </article>
    </div>
  );
}
