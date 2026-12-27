/** The title of a sign-in or register screen, with a line or two about it. */
export function AuthHeading({
  title,
  children,
}: {
  title: string
  children?: React.ReactNode
}) {
  return (
    <div
      data-slot="auth-heading"
      className="mb-5 flex flex-col items-center gap-3 text-center"
    >
      <h1 className="text-3xl font-medium tracking-tight text-balance sm:text-[2.75rem] sm:leading-tight">
        {title}
      </h1>
      {children && (
        <p className="max-w-sm leading-relaxed text-balance text-muted-foreground">
          {children}
        </p>
      )}
    </div>
  )
}
