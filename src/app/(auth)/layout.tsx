import { ApiProvider } from "@/components/shell/api-provider"
import { Logo } from "@/components/common/logo"
import { ThemeMenu } from "@/components/common/theme-menu"
import { AuthArtwork } from "@/features/auth/auth-artwork"

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-svh gap-3 p-3 md:gap-5 md:p-5 lg:grid-cols-[1.12fr_1fr]">
      <div className="auth-card relative flex flex-col items-center justify-center rounded-[1.75rem] px-4 py-16 sm:px-6">
        <div className="absolute top-4 right-4 [&>button]:size-10 [&>button]:rounded-full [&>button]:bg-(--auth-field)">
          <ThemeMenu />
        </div>
        <main className="flex w-full max-w-md flex-col gap-7">
          <div className="flex justify-center">
            <Logo />
          </div>
          <ApiProvider>{children}</ApiProvider>
        </main>
      </div>
      {/* Stays in view while a long form is scrolled. */}
      <aside aria-hidden className="sticky top-5 hidden h-[calc(100svh-2.5rem)] lg:block">
        <AuthArtwork />
      </aside>
    </div>
  )
}
