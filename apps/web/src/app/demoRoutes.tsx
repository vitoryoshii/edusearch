import { lazy } from "react";
import type { RouteObject } from "react-router";
import { AppShell } from "../components/AppShell";
import { PublicLayout } from "../components/PublicLayout";
import { RequireRole } from "./session";

/**
 * Rotas da DEMONSTRAÇÃO (dados fictícios): só existem quando o build define VITE_DEMO_MODE=on
 * (desenvolvimento e servidores de teste do CI). Em produção esta função não é chamada e o
 * bundler remove a demonstração inteira (páginas e dados mock) do código publicado.
 */
export function demoRoutes(): RouteObject[] {
  const ChooseRole = lazy(() => import("../pages/public/ChooseRole"));
  const StudentHome = lazy(() => import("../pages/student/Home"));
  const Search = lazy(() => import("../pages/student/Search"));
  const Matching = lazy(() => import("../pages/student/Matching"));
  const Recommendations = lazy(() => import("../pages/student/Recommendations"));
  const TeacherProfile = lazy(() => import("../pages/student/TeacherProfile"));
  const Schedule = lazy(() => import("../pages/student/Schedule"));
  const BookingSummary = lazy(() => import("../pages/student/BookingSummary"));
  const StudentLessons = lazy(() => import("../pages/student/Lessons"));
  const Checkout = lazy(() => import("../pages/student/Checkout"));
  const StudentOnlineLesson = lazy(() => import("../pages/shared/OnlineLesson").then((m) => ({ default: m.StudentOnlineLesson })));
  const TeacherOnlineLesson = lazy(() => import("../pages/shared/OnlineLesson").then((m) => ({ default: m.TeacherOnlineLesson })));
  const Benefits = lazy(() => import("../pages/teacher/Benefits"));
  const Progress = lazy(() => import("../pages/student/Progress"));
  const StudentProfile = lazy(() => import("../pages/student/Profile"));

  const TeacherDashboard = lazy(() => import("../pages/teacher/Dashboard"));
  const ProfessionalProfile = lazy(() => import("../pages/teacher/ProfessionalProfile"));
  const Specialties = lazy(() => import("../pages/teacher/Specialties"));
  const Availability = lazy(() => import("../pages/teacher/Availability"));
  const Agenda = lazy(() => import("../pages/teacher/Agenda"));
  const TeacherLessons = lazy(() => import("../pages/teacher/Lessons"));
  const Earnings = lazy(() => import("../pages/teacher/Earnings"));
  const TeacherSettings = lazy(() => import("../pages/teacher/Settings"));

  return [
  {
    element: <PublicLayout />,
    children: [{ path: "perfil-de-acesso", element: <ChooseRole /> }],
  },
  {
    path: "aluno",
    element: (
      <RequireRole role="student">
        <AppShell role="student" />
      </RequireRole>
    ),
    children: [
      { index: true, element: <StudentHome /> },
      { path: "buscar", element: <Search /> },
      { path: "assistente", element: <Matching /> },
      { path: "recomendados", element: <Recommendations /> },
      { path: "professores/:id", element: <TeacherProfile /> },
      { path: "professores/:id/agendar", element: <Schedule /> },
      { path: "agendamento/resumo", element: <BookingSummary /> },
      { path: "aulas", element: <StudentLessons /> },
      { path: "aulas/:id", element: <StudentOnlineLesson /> },
      { path: "pagamento/:lessonId", element: <Checkout /> },
      { path: "progresso", element: <Progress /> },
      { path: "perfil", element: <StudentProfile /> },
    ],
  },
  {
    path: "professor",
    element: (
      <RequireRole role="teacher">
        <AppShell role="teacher" />
      </RequireRole>
    ),
    children: [
      { index: true, element: <TeacherDashboard /> },
      { path: "perfil", element: <ProfessionalProfile /> },
      { path: "especialidades", element: <Specialties /> },
      { path: "disponibilidade", element: <Availability /> },
      { path: "agenda", element: <Agenda /> },
      { path: "aulas", element: <TeacherLessons /> },
      { path: "aulas/:id", element: <TeacherOnlineLesson /> },
      { path: "beneficios", element: <Benefits /> },
      { path: "recebimentos", element: <Earnings /> },
      { path: "configuracoes", element: <TeacherSettings /> },
    ],
  },
  ];
}
