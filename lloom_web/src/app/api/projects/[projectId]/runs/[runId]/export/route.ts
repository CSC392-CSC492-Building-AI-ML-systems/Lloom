import { getExport, resultFailure } from "@/lib/api/results";
export async function GET(
    request: Request,
    context: { params: Promise<{ projectId: string; runId: string }> },
) {
    const formats = new URL(request.url).searchParams.getAll("format");
    if (formats.length !== 1 || !["csv", "json"].includes(formats[0]))
        return Response.json(
            { detail: "Choose CSV or JSON export." },
            { status: 422, headers: { "Cache-Control": "no-store" } },
        );
    try {
        const { projectId, runId } = await context.params;
        const upstream = await getExport(projectId, runId, formats[0] as "csv" | "json");
        return new Response(upstream.body, {
            headers: {
                "Content-Type": upstream.headers.get("content-type")!,
                "Content-Disposition": upstream.headers.get("content-disposition")!,
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            },
        });
    } catch (error) {
        const { status, detail } = resultFailure(error, "export");
        return Response.json({ detail }, { status, headers: { "Cache-Control": "no-store" } });
    }
}
