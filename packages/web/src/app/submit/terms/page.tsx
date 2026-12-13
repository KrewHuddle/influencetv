import Link from "next/link";
import { SUBMISSION_TERMS_VERSION } from "@/lib/submissionTerms";

export const metadata = { title: "Content Submission Terms | Influence TV Network" };


export default function SubmissionTermsPage() {
  return (
    <div className="bg-itv-bg px-5 py-12">
      <article className="mx-auto max-w-3xl text-[15px] leading-relaxed text-itv-muted [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_h2]:mt-8 [&_h2]:text-[18px] [&_h2]:font-black [&_h2]:text-itv-text [&_li]:mt-1">
        <p className="font-display text-[10px] font-extrabold uppercase tracking-[2px] text-itv-accent">Submit your content</p>
        <h1 className="mt-2 font-display text-[28px] font-black text-itv-text">Content Submission Terms</h1>
        <p className="text-[12px] text-itv-faint">Version {SUBMISSION_TERMS_VERSION}</p>

        <p>
          These terms are between Influence TV Network (&ldquo;the network&rdquo;) and the person or company sending in
          content (&ldquo;you&rdquo;). By ticking the box when you submit, you agree to them for that submission.
        </p>

        <h2>1. You own it</h2>
        <ul>
          <li>You keep ownership of your content.</li>
          <li>
            You confirm you own or have permission for everything in it, including music, footage, logos and the people
            who appear in it, and that it doesn&rsquo;t break anyone else&rsquo;s rights or the law.
          </li>
        </ul>

        <h2>2. What you let the network do</h2>
        <ul>
          <li>
            Stream it, schedule it on its channels, offer it on demand, and place ads around it on the Influence TV
            website, TV apps (Fire TV, Roku) and phone apps.
          </li>
          <li>Make the copies and formats needed to do that, and use short clips, stills and the title to promote it.</li>
          <li>This permission is not exclusive: you can keep showing your content anywhere else.</li>
        </ul>

        <h2>3. Review</h2>
        <ul>
          <li>Nothing you send in is public until the network approves it. The network decides what it airs and when.</li>
          <li>The network may decline a submission, or remove content later, for any reason, including its content rules.</li>
        </ul>

        <h2>4. Your share of ad money</h2>
        <ul>
          <li>You earn 40% of the net ad revenue the network collects from ads shown with your content.</li>
          <li>To be paid, set up payouts in your Creator Studio. Payouts follow the network&rsquo;s regular payout schedule.</li>
          <li>Submitting is free. The network doesn&rsquo;t charge you to air approved content.</li>
        </ul>

        <h2>5. Taking it down</h2>
        <ul>
          <li>You can ask the network to remove your content any time by replying to any network email. It comes down within 30 days.</li>
          <li>Money earned up to removal is still paid.</li>
        </ul>

        <h2>6. Other</h2>
        <ul>
          <li>The network can update these terms. New submissions use the version shown when you submit.</li>
        </ul>

        <p className="mt-10 text-[13px]">
          <Link href="/submit" className="text-itv-accent">Back to Submit your content</Link>
        </p>
      </article>
    </div>
  );
}
