export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-2 px-4 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">Logs to evals</h1>
      <p className="text-muted-foreground">
        Upload production LLM logs and find the cheapest model that keeps quality.
      </p>
    </main>
  );
}
