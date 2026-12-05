import { lazy } from "react";
import { Navigate, createBrowserRouter, useSearchParams, type RouteObject } from "react-router";
import { AppShell } from "../components/AppShell";
import { OnboardingLayout } from "../components/Onboarding";
import { sanitizeNext } from "../lib/auth/oauth";
import { SuspenseOutlet } from "../components/PublicLayout";
import { ErrorScreen, RouteError } from "../components/RouteError";
import { RequireAccount } from "./account";
import { RequireAuth } from "./auth";
import { demoRoutes } from "./demoRoutes";
import { legacyRedirects } from "./legacyRedirects";

// Cada tela vira um chunk separado: o aluno não baixa o código do professor e vice-versa.
const Entry = lazy(() => import("../pages/public/Entry"));
const EmailConfirmed = lazy(() => import("../pages/public/AuthLink").then((m) => ({ default: m.EmailConfirmed })));
const NewPassword = lazy(() => import("../pages/public/AuthLink").then((m) => ({ default: m.NewPassword })));
// Conta real (Google Identity Services + Supabase Auth). Separada da demonstração.
const AccountDashboard = lazy(() => import("../pages/account/Dashboard"));
const AccountProfile = lazy(() => import("../pages/account/Profile"));
const AccountSettings = lazy(() => import("../pages/account/Settings"));
const AccountWelcome = lazy(() => import("../pages/account/Welcome"));
const StudentOnboarding = lazy(() => import("../pages/account/StudentOnboarding"));
const TeacherOnboarding = lazy(() => import("../pages/account/TeacherOnboarding"));
const AccountAgenda = lazy(() => import("../pages/account/Agenda"));
const AccountExplore = lazy(() => import("../pages/account/Explore"));
const AccountTeacherDetails = lazy(() => import("../pages/account/TeacherDetails"));
const AccountProfessionalProfile = lazy(() => import("../pages/account/TeacherDetails").then((m) => ({ default: m.OwnProfessionalProfile })));
const AccountLessons = lazy(() => import("../pages/account/Lessons"));
// Pagamentos Pix (Fase 5): redirecionam para /conta se VITE_STAGE_PAYMENTS=off.
const AccountPayment = lazy(() => import("../pages/account/Payment"));
const AccountPayments = lazy(() => import("../pages/account/Payments"));
const AccountCredentialing = lazy(() => import("../pages/account/Credentialing"));
const AccountLessonProtection = lazy(() => import("../pages/account/LessonProtection"));
const AccountRecommendations = lazy(() => import("../pages/account/SmartMatch"));
const AccountLearning = lazy(() => import("../pages/account/Learning"));
const GoogleCalendarReturn = lazy(() => import("../pages/account/GoogleCalendarReturn"));


/** Títulos das páginas: regra pura em lib/routeTitles (testada sem navegador). */
export { ROUTE_TITLES, titleFor } from "../lib/routeTitles";

/**
 * /entrar e /cadastro (links antigos) levam à entrada única, preservando
 * somente um `next` interno e seguro (ver sanitizeNext).
 */
function LegacyEntryRedirect() {
  const [params] = useSearchParams();
  const next = params.get("next");
  return <Navigate to={next ? `/?next=${encodeURIComponent(sanitizeNext(next))}` : "/"} replace />;
}

const routes: RouteObject[] = [
  {
    errorElement: <RouteError />,
    children: [
      {
        // Entrada única (Google + demonstração). /entrar e /cadastro são rotas legadas.
        element: <SuspenseOutlet />,
        children: [
          { index: true, element: <Entry /> },
          { path: "entrar", element: <LegacyEntryRedirect /> },
          { path: "cadastro", element: <LegacyEntryRedirect /> },
          // Retorno dos links enviados por e-mail (Supabase, PKCE).
          { path: "auth/confirmacao", element: <EmailConfirmed /> },
          { path: "auth/nova-senha", element: <NewPassword /> },
        ],
      },
      {
        // Primeiro acesso e cadastro em etapas (sem menu lateral).
        path: "conta",
        element: (
          <RequireAuth>
            <RequireAccount>
              <OnboardingLayout />
            </RequireAccount>
          </RequireAuth>
        ),
        children: [
          { path: "boas-vindas", element: <AccountWelcome /> },
          { path: "cadastro/aluno", element: <StudentOnboarding /> },
          { path: "cadastro/professor", element: <TeacherOnboarding /> },
        ],
      },
      {
        path: "conta",
        element: (
          <RequireAuth>
            <RequireAccount>
              <AppShell role="account" />
            </RequireAccount>
          </RequireAuth>
        ),
        children: [
          { index: true, element: <AccountDashboard /> },
          { path: "perfil", element: <AccountProfile /> },
          { path: "configuracoes", element: <AccountSettings /> },
          // Agenda real (Fase 3A): as páginas redirecionam para /conta se VITE_STAGE_SCHEDULING=off.
          { path: "agenda", element: <AccountAgenda /> },
          // Marketplace real (Fase 4A): catálogo, perfil público + reserva e aulas.
          { path: "explorar", element: <AccountExplore /> },
          { path: "recomendacoes", element: <AccountRecommendations /> },
          { path: "professores/:id", element: <AccountTeacherDetails /> },
          { path: "aulas", element: <AccountLessons /> },
          { path: "aulas/:id", element: <AccountLessonProtection /> },
          { path: "estudos", element: <AccountLearning /> },
          { path: "pagamentos", element: <AccountPayments /> },
          { path: "pagamentos/:id", element: <AccountPayment /> },
          { path: "perfil-profissional", element: <AccountProfessionalProfile /> },
          { path: "credenciamento", element: <AccountCredentialing /> },
          { path: "agenda/google/retorno", element: <GoogleCalendarReturn /> },
        ],
      },
      ...(import.meta.env.VITE_DEMO_MODE === "on" ? demoRoutes() : legacyRedirects),
      { path: "*", element: <ErrorScreen notFound /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
