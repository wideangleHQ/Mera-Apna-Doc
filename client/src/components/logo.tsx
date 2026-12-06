import Image from "next/image";
import mark from "@/assets/Images/Mera Apna Doc Logo.png";

/** The artwork is never recoloured; in dark theme it sits on a light tile so it stays legible. */
export function Logo({ wordmark = true }: { wordmark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="flex rounded-lg p-0.5 dark-tile">
        <Image src={mark} alt={wordmark ? "" : "MeraApnaDoc"} width={36} height={32} priority />
      </span>
      {wordmark && <span className="text-lg font-bold tracking-tight">MeraApnaDoc</span>}
    </span>
  );
}
