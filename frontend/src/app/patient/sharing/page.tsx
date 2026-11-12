import { Share2 } from "lucide-react";
import { ConsentManager } from "@/components/ConsentManager";
import { PageHeader } from "@/components/states";

export default function PatientSharingPage() {
  return (
    <>
      <PageHeader icon={Share2} title="Chia sẻ hồ sơ" description="Quyết định bác sĩ nào được xem loại hồ sơ nào, trong bao lâu. Thu hồi bất cứ lúc nào." />
      <ConsentManager />
    </>
  );
}
