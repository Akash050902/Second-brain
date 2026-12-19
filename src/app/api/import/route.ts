import { NextRequest, NextResponse } from "next/server";
import { isSessionAuthenticated } from "@/lib/auth/session";
import { importMixedExportFiles } from "@/lib/import/service";

const MAX_FILES = 10;
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const MAX_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MB combined
const ALLOWED_EXTENSIONS = [".json", ".csv", ".js", ".txt"];

export async function POST(request: NextRequest) {
  if (!(await isSessionAuthenticated())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data upload containing export file(s)." },
      { status: 400 }
    );
  }

  const uploadedEntries = formData
    .getAll("files")
    .filter((entry): entry is File => entry instanceof File);

  if (uploadedEntries.length === 0) {
    return NextResponse.json(
      { error: "No files uploaded. Select at least one .json, .csv, .js, or .txt file." },
      { status: 400 }
    );
  }

  if (uploadedEntries.length > MAX_FILES) {
    return NextResponse.json(
      { error: `Too many files uploaded (max ${MAX_FILES} files per import).` },
      { status: 400 }
    );
  }

  let totalBytes = 0;
  const parsedFiles: Array<{ name: string; rawText: string }> = [];

  for (const file of uploadedEntries) {
    const fileName = file.name || "export.json";
    const lowerName = fileName.toLowerCase();
    if (!ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
      return NextResponse.json(
        {
          error: `Unsupported file "${fileName}". Supported formats: .json, .csv, .js, .txt.`,
        },
        { status: 400 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json(
        { error: `File "${fileName}" is empty.` },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        {
          error: `File "${fileName}" exceeds the 10 MB per-file limit.`,
        },
        { status: 413 }
      );
    }

    totalBytes += file.size;
    if (totalBytes > MAX_TOTAL_BYTES) {
      return NextResponse.json(
        { error: "Combined upload size exceeds the 25 MB limit." },
        { status: 413 }
      );
    }

    try {
      const rawText = await file.text();
      parsedFiles.push({ name: fileName, rawText });
    } catch {
      return NextResponse.json(
        { error: `Could not read "${fileName}".` },
        { status: 400 }
      );
    }
  }

  try {
    const summary = await importMixedExportFiles(parsedFiles);
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to import uploaded file(s).",
      },
      { status: 400 }
    );
  }
}
