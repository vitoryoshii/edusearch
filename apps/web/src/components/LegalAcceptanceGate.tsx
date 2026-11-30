import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Checkbox, Dialog, useToast } from "@edusearch/ui";
import { useAccount } from "../app/account";
import { useAuth } from "../app/auth";
import { describeError } from "../lib/api/client";
import { legalApi, type MyLegal } from "../lib/api/legal";
import { useAccountUid } from "../lib/query/hooks";

/**
 * Aceite versionado dos documentos jurídicos VIGENTES (inclusive reaceite de nova versão).
 *
 * - Só aparece quando a API informa pendências: enquanto os documentos forem apenas candidatos
 *   (não vigentes), nada é exibido e nada é registrado.
 * - Nada vem marcado: cada documento exige uma caixa marcada pela própria pessoa.
 * - O servidor define versão, documento e horário; aceites anteriores ficam no histórico.
 * - Falha da API não bloqueia o uso (o servidor continua sendo a fonte de verdade).
 * - Fechar adia só nesta página: o pedido volta no próximo carregamento até o aceite.
 */
export function LegalAcceptanceGate() {
  const uid = useAccountUid();
  // Só com a API de perfil ligada (modo servidor); sem API não há aceite a consultar.
  const server = useAccount().mode === "server";
  const auth = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const key = ["edusearch", "user", uid, "legal"];
  const legal = useQuery({ queryKey: key, queryFn: ({ signal }) => legalApi.mine(signal), enabled: !!uid && server, retry: false, staleTime: 5 * 60_000 });
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [later, setLater] = useState(false);
  const pending = legal.data?.pending ?? [];
  const reacceptance = pending.some((p) => legal.data?.acceptances.some((a) => a.document === p.document));
  const accept = useMutation({
    mutationFn: () => legalApi.accept(pending.map((p) => p.document), reacceptance ? "reacceptance" : "account"),
    onSuccess: (data: MyLegal) => {
      qc.setQueryData(key, data);
      setChecked({});
      toast({ title: "Aceite registrado", description: "A versão aceita e a data ficam no histórico da sua conta.", tone: "success" });
    },
    onError: (e) => toast({ title: "Não foi possível registrar o aceite", description: describeError(e), tone: "error" }),
  });
  if (!pending.length || later) return null;
  const all = pending.every((p) => checked[p.id]);
  return (
    <Dialog
      open
      onClose={() => setLater(true)}
      title={reacceptance ? "Documentos atualizados" : "Antes de continuar"}
      description={
        reacceptance
          ? "Publicamos novas versões que exigem o seu aceite. Seus aceites anteriores continuam registrados."
          : "Leia e aceite os documentos vigentes do EduSearch para usar a sua conta."
      }
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => void auth.signOut()}>
            Sair da conta
          </Button>
          <Button onClick={() => accept.mutate()} disabled={!all || accept.isPending} loading={accept.isPending} data-testid="legal-accept">
            Aceitar e continuar
          </Button>
        </div>
      }
    >
      <ul className="space-y-3" data-testid="legal-gate">
        {pending.map((p) => (
          <li key={p.id} className="rounded-card border border-line p-3">
            <Checkbox
              checked={!!checked[p.id]}
              onChange={(e) => setChecked((c) => ({ ...c, [p.id]: e.target.checked }))}
              label={
                <span>
                  {p.acceptance_kind === "acknowledge" ? "Li e estou ciente da " : "Li e aceito os termos de "}
                  <a href={p.url} target="_blank" rel="noreferrer" className="font-medium text-link underline underline-offset-4">
                    {p.title}
                    <span className="sr-only"> (abre em nova aba)</span>
                  </a>{" "}
                  <span className="text-fg-muted">(versão {p.version})</span>
                </span>
              }
            />
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
