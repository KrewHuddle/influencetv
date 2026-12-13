import { redirect } from "next/navigation";

// The Channel Partner Agreement became the Non-Exclusive Carriage Agreement.
export default function ChannelAgreementPage() {
  redirect("/carriage-agreement");
}
