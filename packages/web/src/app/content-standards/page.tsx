import Link from "next/link";
import { CARRIAGE_VERSION } from "@/lib/agreements";

export const metadata = {
  title: "Content Standards | Influence TV Network",
  description: "What can and can't air on Influence TV: our morality and content standards for channels and creators.",
};

const PROSE =
  "mx-auto max-w-3xl text-[15px] leading-relaxed text-itv-muted [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_h2]:mt-9 [&_h2]:text-[18px] [&_h2]:font-black [&_h2]:text-itv-text [&_h3]:mt-5 [&_h3]:font-bold [&_h3]:text-itv-text [&_li]:mt-1.5 [&_strong]:text-itv-text";

export default function ContentStandardsPage() {
  return (
    <div className="bg-itv-bg px-5 py-12">
      <article className={PROSE}>
        <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-accent">Influence TV Network</p>
        <h1 className="mt-2 font-display text-[30px] font-black text-itv-text">Morality &amp; Content Standards</h1>
        <p className="text-[12px] text-itv-faint">Version {CARRIAGE_VERSION} · part of the <Link href="/carriage-agreement" className="text-itv-accent">Carriage Agreement</Link></p>

        <p>
          Influence TV is a faith, family and purpose network. Families should be able to leave it on. These standards
          apply to everything carried on the network: channels, shows, films, shorts, live streams, ads, thumbnails,
          titles and descriptions. Every channel and creator agrees to them before anything airs.
        </p>

        <h2>1. The morality clause</h2>
        <p>
          <strong>
            Content may not include sex, nudity or violence, or any other destructive behavior or lifestyle, that
            glorifies or promotes that behavior or lifestyle, unless it serves a clear purpose that ends in a lesson
            or teaching.
          </strong>
        </p>
        <p>In practice, hard subjects are welcome when the story is going somewhere. Content may show:</p>
        <ul>
          <li>addiction, violence, crime, infidelity, abuse or other destructive choices,</li>
          <li>when the content shows their cost and consequences, and</li>
          <li>when it leads to a lesson, testimony, warning, redemption or teaching.</li>
        </ul>
        <p>Content that does any of the following is not allowed, even if it adds a moral at the end:</p>
        <ul>
          <li>celebrates the behavior, makes it look glamorous, or invites viewers to copy it,</li>
          <li>dwells on it for shock or excitement.</li>
        </ul>
        <p>The test: when the credits roll, is the viewer pointed toward something better?</p>

        <h2>2. Never allowed, whatever the purpose</h2>
        <ul>
          <li>Sexual acts shown on screen, pornography, or sexually explicit dialogue.</li>
          <li>
            Nudity, including exposed genitals, buttocks or female breasts. The one exception is non-sexual medical
            or educational context, approved in advance by the network.
          </li>
          <li>Any sexual content involving, or sexualizing, anyone under 18.</li>
          <li>Graphic gore, torture or real-world violence shown for shock.</li>
          <li>Content that promotes self-harm, suicide or eating disorders, or gives instructions for them.</li>
          <li>
            Hate speech, or content that demeans people for their race, ethnicity, nationality, religion, sex,
            disability or similar traits.
          </li>
          <li>Instructions for making weapons, drugs or anything meant to hurt people.</li>
          <li>Promotion of illegal drugs, gambling, or the misuse of alcohol or tobacco.</li>
          <li>Occult practice presented as something to take up.</li>
          <li>Harassment, threats, or sharing anyone&rsquo;s private information.</li>
          <li>Anything illegal, or anything you don&rsquo;t have the rights to.</li>
        </ul>

        <h2>3. Allowed with care</h2>
        <h3>Romance and marriage</h3>
        <ul>
          <li>Affection, dating and married life are welcome.</li>
          <li>Kissing and implied intimacy within the story are fine. Anything beyond that is not shown.</li>
          <li>Marriage and relationship teaching may discuss sex frankly and respectfully, as teaching, never as entertainment.</li>
        </ul>
        <h3>Violence</h3>
        <ul>
          <li>Action, conflict, historical, biblical and true-crime content is fine with limited, non-graphic violence.</li>
          <li>The story must make clear that violence has consequences.</li>
        </ul>
        <h3>Language</h3>
        <ul>
          <li>No strong profanity, slurs, or taking God&rsquo;s name in vain.</li>
          <li>Mild language in a real testimony or interview may be allowed. It may be bleeped or rated.</li>
        </ul>
        <h3>Substance use and crime</h3>
        <ul>
          <li>Content may show substance use and crime when the point is the cost, the recovery or the lesson.</li>
        </ul>
        <h3>Dress</h3>
        <ul>
          <li>Modest. No lingerie, or swimwear or outfits shot to be sexual.</li>
        </ul>

        <h2>4. Ads, thumbnails and titles</h2>
        <ul>
          <li>The same standards apply to ads, thumbnails, titles and descriptions.</li>
          <li>No clickbait that is sexual or violent, even when the video itself is fine.</li>
        </ul>

        <h2>5. Ratings and labels</h2>
        <ul>
          <li>Every title must carry an honest content rating.</li>
          <li>The network may change a rating, add a viewer advisory, or keep a title off the main channel or out of family rows.</li>
        </ul>

        <h2>6. Conduct</h2>
        <ul>
          <li>
            The network may suspend or remove a channel or creator for public conduct that brings serious disrepute
            on the network or works against its mission. This includes criminal acts, promoting the behavior these
            standards rule out, or hateful public statements.
          </li>
          <li>The network decides in good faith, after giving the channel or creator a chance to respond where it can.</li>
        </ul>

        <h2>7. Enforcement</h2>
        <ul>
          <li>
            Content is reviewed before it goes public. An automatic check also looks at uploads, and anything it
            flags waits for a person to review it.
          </li>
          <li>
            The network decides whether content meets these standards. It may decline, edit the rating of, remove or
            stop scheduling any content.
          </li>
          <li>It may also suspend or end a channel or creator for serious or repeated violations.</li>
          <li>
            Ad money earned from content removed for a serious violation may be withheld. Ad money earned from
            content that met the standards is still paid.
          </li>
          <li>To appeal a decision, reply to the email that tells you about it.</li>
          <li>To report content on Influence TV, use the <Link href="/support" className="text-itv-accent">Help page</Link>.</li>
        </ul>

        <p className="mt-10 text-[13px]">
          <Link href="/get-on-influence" className="text-itv-accent">Get your content on Influence TV</Link>
        </p>
      </article>
    </div>
  );
}
