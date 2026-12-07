import GuestReader from "./reader";

export default async function SharedCookbook({ params }: { params: Promise<{ token: string }> }) {
  return <GuestReader token={(await params).token} />;
}
