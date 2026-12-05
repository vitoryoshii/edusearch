import { Navigate } from "react-router";
import { Card } from "@edusearch/ui";
import { hasRole, useServerMe } from "../../app/account";
import { PageHeader } from "../../components/PageHeader";
import {
  ContestCard,
  CredentialStatusCard,
  DocumentPrivacyNotice,
  DocumentsCard,
  DossierForm,
  EvidenceCard,
  SubmitCard,
  useCredentialing,
} from "../../components/CredentialingFlow";
import { describeError } from "../../lib/api/client";
import { canEdit, hasRequiredDocuments } from "../../lib/credentialing";
import { useAccountUid } from "../../lib/query/hooks";

/** Jornada de credenciamento do professor: dados, documentos, validação, resultado e contestação. */
export default function Credentialing() {
  const me = useServerMe();
  const uid = useAccountUid();
  const isTeacher = hasRole(me, "teacher");
  const { verification, progress, status, documents } = useCredentialing(uid, isTeacher);
  if (!me) return null;
  if (!isTeacher) return <Navigate to="/conta" replace />;

  return (
    <>
      <PageHeader
        eyebrow="Professor"
        title="Credenciamento"
        description="Validamos sua identidade e formação antes de publicar seu perfil. Seus documentos ficam privados e nunca aparecem no perfil público."
      />
      <div className="space-y-6" data-testid="credentialing" data-status={status ?? "none"}>
        <CredentialStatusCard status={status} progress={progress.data} />

        {verification.isError && <Card><p className="text-sm text-danger-text">{describeError(verification.error)}</p></Card>}

        {canEdit(status) && !verification.isLoading && <DossierForm initial={verification.data ?? null} uid={uid} />}
        {status !== null && canEdit(status) && <DocumentPrivacyNotice />}
        {status !== null && canEdit(status) && <DocumentsCard uid={uid} documents={documents} />}
        {status !== null && canEdit(status) && <SubmitCard uid={uid} ready={hasRequiredDocuments(documents)} />}
        {progress.data && progress.data.evidence.length > 0 && <EvidenceCard progress={progress.data} />}
        {progress.data && <ContestCard uid={uid} progress={progress.data} />}
      </div>
    </>
  );
}
