import { executionMutation } from "@/lib/api/execution-route";
export const runtime = "nodejs";
export async function POST(
    request: Request,
    context: { params: Promise<{ projectId: string; runId: string }> },
) {
    const { projectId, runId } = await context.params;
    return executionMutation(request, projectId, runId, "cancel");
}
