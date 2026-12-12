import Link from "next/link";

export default function NotFound() {
  return (
    <div className="space-y-2 rounded-xl p-6 ring-1 ring-foreground/10">
      <h1 className="font-medium">Not found</h1>
      <p className="text-sm text-muted-foreground">
        This project, run or case does not exist.{" "}
        <Link href="/" className="underline">
          Back to projects
        </Link>
      </p>
    </div>
  );
}
