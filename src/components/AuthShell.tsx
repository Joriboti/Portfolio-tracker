import { NeonAuthUIProvider } from "@neondatabase/neon-js/auth/react";
import { authClient } from "@/lib/auth";
import { AUTH_LABELS } from "@/lib/auth-labels";
import { useLocale } from "@/components/LocaleLink";

// The Neon Auth UI provider, mounted only around the views that need it
// (<AuthView> and <AccountView>). Keeping it out of main.tsx keeps the auth UI
// bundle off every public landing page; the settings here must stay identical
// in both places, which is why they live in one component.
export function AuthShell({ children }: { children: React.ReactNode }) {
  const locale = useLocale();
  return (
    <NeonAuthUIProvider
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      authClient={authClient as any}
      emailOTP
      magicLink
      localization={AUTH_LABELS[locale]}
    >
      <div className="auth-ui flex w-full justify-center">{children}</div>
    </NeonAuthUIProvider>
  );
}
