import { auth, signIn } from "@/lib/auth/config";
import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import Image from "next/image";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; approvals?: string; request?: string }>;
}) {
  const session = await auth();
  const { error, approvals, request } = await searchParams;
  const review = approvals === "1";
  const id = typeof request === "string" && /^FC-[0-9A-F]{20}$/.test(request) ? request : null;
  const destination = review ? `/desktop/approvals${id ? `?request=${id}` : ""}` : "/";
  if (session?.user) redirect(destination);

  async function login(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");
    try {
      await signIn("credentials", { email, password, redirectTo: destination });
    } catch (cause) {
      // A wrong email or password returns to this form with its message, for
      // the ordinary sign-in as well as for the approvals window.
      if (cause instanceof AuthError && cause.type === "CredentialsSignin") {
        redirect(`/login?${review ? "approvals=1&" : ""}error=CredentialsSignin${id ? `&request=${id}` : ""}`);
      }
      throw cause;
    }
  }

  return (
    <div className="fc-hero fc-dots flex min-h-screen flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="fc-card p-8 shadow-2xl">
          <Image
            src="/branding/wordmark-tagline.svg"
            alt="FlatClaw, Private AI Platform"
            width={220}
            height={66}
            priority
            className="mb-6 h-14 w-auto"
          />
          <div className="fc-eyebrow mb-1.5">FlatClaw Portal</div>
          <h1 className="fc-title text-2xl text-[hsl(var(--fc-fg-primary))]">Sign in</h1>
          <p className="mb-5 mt-2 text-sm text-[hsl(var(--fc-fg-secondary))]">{review
            ? "Sign in with your Portal account to review approvals. Signing in does not approve anything."
            : "Use your work account to connect services and set up FlatCoworker or FlatCode."}</p>
          {error && (
            <div className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200">
              That email and password do not match an account here.
            </div>
          )}
          <form action={login} className="space-y-4">
            <label className="block">
              <span className="text-sm font-medium text-[hsl(var(--fc-fg-secondary))]">Email</span>
              <input name="email" type="email" required autoComplete="email" className="fc-input mt-1" />
            </label>
            <label className="block">
              <span className="text-sm font-medium text-[hsl(var(--fc-fg-secondary))]">Password</span>
              <input name="password" type="password" required autoComplete="current-password" className="fc-input mt-1" />
            </label>
            <button type="submit" className="fc-btn fc-btn-primary w-full">
              Sign in
            </button>
          </form>
        </div>
        <p className="mt-6 text-center text-[11px] uppercase tracking-widest text-[hsl(var(--brand-accent-fg))/0.6]">
          <a
            href="https://github.com/skytruax/FlatClaw"
            target="_blank"
            rel="noopener noreferrer"
            className="transition hover:text-[hsl(var(--brand-accent))]"
          >
            A Kirk Open Source Community Project
          </a>
        </p>
      </div>
    </div>
  );
}
