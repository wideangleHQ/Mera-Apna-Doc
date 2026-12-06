import { LinkButton, PageHeader, Pending } from "@/components/ui";

export default function ResetPassword() {
  return (
    <>
      <PageHeader title="Reset password" />
      <Pending id="HOI-08">
        Password reset will be available, but how the reset code or link reaches you has not been decided yet.
      </Pending>
      <LinkButton href="/doctor/login" variant="secondary">Back to sign in</LinkButton>
    </>
  );
}
