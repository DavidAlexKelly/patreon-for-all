import { ButtonLink, Empty } from "@/components/ui";

export default function NotFound() {
  return <div className="wrap py-16"><Empty title="We can't find that page" action={<ButtonLink href="/explore">Explore creators</ButtonLink>}>The link may be old, or the creator may have taken it down.</Empty></div>;
}
