import { ApiProvider } from "@/components/shell/api-provider"
import { Logo } from "@/components/common/logo"
import { ThemeMenu } from "@/components/common/theme-menu"

export default function SetupLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-sidebar">
      <header className="sticky top-0 z-20 flex items-center justify-between bg-sidebar/90 p-4 backdrop-blur md:px-6">
        <Logo />
        <ThemeMenu />
      </header>
      <main className="mx-auto w-full max-w-lg flex-1 px-4 pt-[8vh] pb-16 has-[[data-wide]]:max-w-5xl">
        <ApiProvider>{children}</ApiProvider>
      </main>
    </div>
  )
}
