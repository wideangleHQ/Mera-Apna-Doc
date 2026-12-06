import { LinkButton } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md space-y-3 p-6 text-center">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <LinkButton href="/">Go to the start page</LinkButton>
    </main>
  );
}
