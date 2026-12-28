export default function SettingsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const version = process.env.NESTEGG_VERSION;
  return <>
    {children}
    <p className="mt-8 text-center text-sm text-muted tabular-nums">{version ? `Version ${version}` : "Development"}</p>
  </>;
}
