"use client";
import { Button, Empty } from "@/components/ui";

export default function Problem({ reset }: { reset: () => void }) {
  return <div className="wrap py-16"><Empty title="This page stopped working" action={<Button onClick={reset}>Try again</Button>}>Nothing was charged or changed. If it keeps happening, reset the demo from the bottom of the page.</Empty></div>;
}
