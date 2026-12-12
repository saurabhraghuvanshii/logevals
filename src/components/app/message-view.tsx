import type { ChatMessage, IncumbentOutput, ToolCall } from "@/core/ingest/types";
import { messageText } from "@/core/ingest/text";

function prettyArgs(args: string): string {
  try {
    return JSON.stringify(JSON.parse(args), null, 2);
  } catch {
    return args;
  }
}

export function ToolCalls({ calls }: { calls: readonly ToolCall[] }) {
  if (calls.length === 0) return null;
  return (
    <ul className="space-y-2">
      {calls.map((c, i) => (
        <li key={i} className="rounded-md bg-muted p-2">
          <p className="font-mono text-xs font-medium">→ {c.function.name}()</p>
          <pre className="mt-1 overflow-x-auto font-mono text-xs whitespace-pre-wrap">
            {prettyArgs(c.function.arguments)}
          </pre>
        </li>
      ))}
    </ul>
  );
}

/** A model answer: its text and any tool calls. */
export function AnswerView({ output }: { output: IncumbentOutput | null }) {
  if (!output) return <p className="text-sm text-muted-foreground">No answer.</p>;
  return (
    <div className="space-y-2">
      {output.content ? (
        <pre className="font-sans text-sm whitespace-pre-wrap break-words">{output.content}</pre>
      ) : null}
      <ToolCalls calls={output.toolCalls} />
      {!output.content && output.toolCalls.length === 0 ? (
        <p className="text-sm text-muted-foreground">Empty answer.</p>
      ) : null}
    </div>
  );
}

const ROLE: Record<string, string> = {
  system: "System",
  developer: "Developer",
  user: "User",
  assistant: "Assistant",
  tool: "Tool result",
  function: "Function result",
};

/** The request's conversation. Long system prompts are collapsed. */
export function ConversationView({ messages }: { messages: readonly ChatMessage[] }) {
  return (
    <ol className="space-y-2">
      {messages.map((m, i) => {
        const text = messageText(m);
        const long = m.role === "system" || m.role === "developer";
        const body = (
          <>
            {text ? (
              <pre className="font-sans text-sm whitespace-pre-wrap break-words">{text}</pre>
            ) : null}
            <ToolCalls calls={m.tool_calls ?? []} />
          </>
        );
        return (
          <li key={i} className="rounded-lg p-3 ring-1 ring-foreground/10">
            {long ? (
              <details>
                <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                  {ROLE[m.role] ?? m.role} prompt ({text.length.toLocaleString("en-US")} characters)
                </summary>
                <div className="mt-2">{body}</div>
              </details>
            ) : (
              <>
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  {ROLE[m.role] ?? m.role}
                </p>
                {body}
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}
