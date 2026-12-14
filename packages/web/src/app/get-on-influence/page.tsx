import Link from "next/link";

export const metadata = {
  title: "Get your content on Influence TV | Influence TV Network",
  description: "Send in your film, show or series, or start your own channel on Influence TV: website, Fire TV, Roku and phones.",
};

const PATHS = [
  {
    eyebrow: "Send in your content",
    title: "Submit a film, show or series",
    body: "Upload your finished videos or paste YouTube links. Our team reviews them, and approved content airs on Influence TV and plays on demand. You keep the rights and 40% of the ad money it earns.",
    points: ["No channel to run", "Upload files up to 10 GB each, or YouTube links", "Free to submit"],
    href: "/submit",
    cta: "Submit your content",
  },
  {
    eyebrow: "Run your own channel",
    title: "Start a channel",
    body: "Get your own channel page with your art, shows and schedule. Upload and schedule everything yourself from your studio. Start free on the Partner plan and keep 40% of your ad money, or upgrade for live TV and 50%.",
    points: ["Your own channel and studio", "Live and on-demand", "Reviewed before it goes public"],
    href: "/partners/start",
    cta: "Start your channel",
  },
];

export default function GetOnInfluencePage() {
  return (
    <div className="bg-itv-bg px-5 py-14">
      <div className="mx-auto max-w-5xl">
        <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-accent">Creators &amp; producers</p>
        <h1 className="mt-2 font-display text-[clamp(2rem,4vw,3rem)] font-black leading-tight tracking-[-0.5px]">
          Get your content on Influence TV
        </h1>
        <p className="mt-3 max-w-2xl text-[16px] text-itv-muted">
          Faith, family, business and inspiring stories, on the website, Fire TV, Roku and phones. Pick the way that fits you.
        </p>

        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {PATHS.map((p) => (
            <div key={p.href} className="flex flex-col border border-itv-border bg-itv-surface p-7">
              <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-cyan">{p.eyebrow}</p>
              <h2 className="mt-2 font-display text-[24px] font-black">{p.title}</h2>
              <p className="mt-3 text-[15px] leading-relaxed text-itv-muted">{p.body}</p>
              <ul className="mt-4 space-y-1.5 text-[14px]">
                {p.points.map((pt) => (
                  <li key={pt} className="flex gap-2"><span className="text-itv-accent">✓</span>{pt}</li>
                ))}
              </ul>
              <div className="mt-auto pt-6">
                <Link href={p.href} className="inline-block bg-itv-accent px-6 py-3 text-[15px] font-bold text-itv-on-accent hover:bg-itv-accent-strong">
                  {p.cta}
                </Link>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-8 border border-itv-border p-6">
          <p className="text-[15px] font-black">How onboarding works</p>
          <ol className="mt-3 grid gap-3 text-[14px] text-itv-muted sm:grid-cols-4">
            {[
              "Create a free account and confirm your email",
              "Add your content (or set up your channel)",
              "Sign the non-exclusive Carriage Agreement and our Content Standards",
              "Our team reviews it, then it goes live",
            ].map((t, i) => (
              <li key={t} className="flex gap-2">
                <span className="font-mono font-black text-itv-accent">{i + 1}</span>
                {t}
              </li>
            ))}
          </ol>
          <p className="mt-4 text-[13px] text-itv-faint">
            Read them any time: <Link href="/carriage-agreement" className="text-itv-accent">Carriage Agreement</Link> ·{" "}
            <Link href="/content-standards" className="text-itv-accent">Morality &amp; Content Standards</Link>
          </p>
        </div>

        <p className="mt-8 text-[13px] text-itv-faint">
          Want your own branded apps instead? <Link href="/partners#whitelabel" className="text-itv-accent">See white-label</Link>.
          Questions? <Link href="/support" className="text-itv-accent">Contact us</Link>.
        </p>
      </div>
    </div>
  );
}
