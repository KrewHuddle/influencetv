import { redirect } from "next/navigation";

// Submission terms are part of the Non-Exclusive Carriage Agreement.
export default function SubmissionTermsPage() {
  redirect("/carriage-agreement");
}
