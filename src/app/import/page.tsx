import { ProtectedPage } from "@/components/protected-page";
import { ImportUploader } from "@/components/import-uploader";

export default function ImportPage() {
  return (
    <ProtectedPage
      title="Import Data Export"
      subtitle="Step 5 — Import official Instagram Download Your Information JSON files"
    >
      <ImportUploader />
    </ProtectedPage>
  );
}
