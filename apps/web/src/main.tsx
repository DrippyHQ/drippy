import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import '@fontsource-variable/inter';
import '@fontsource-variable/bricolage-grotesque/opsz.css';
import '@fontsource/fredoka/600.css';
import './styles.css';
import { ApiError } from './lib/api.ts';
import { useSession } from './lib/queries.ts';
import { AuthPage } from './pages/AuthPage.tsx';
import { InvitePage } from './pages/InvitePage.tsx';
import { NewWorkspacePage } from './pages/NewWorkspacePage.tsx';
import { MyWork, TrashPage } from './pages/MyWork.tsx';
import { WorkspaceLayout } from './pages/WorkspaceLayout.tsx';
import { ListPage } from './pages/ListPage.tsx';
import { SpaceOverviewPage } from './pages/SpaceOverviewPage.tsx';
import { TaskKeyPage } from './pages/TaskKeyPage.tsx';
import { InboxPage } from './pages/InboxPage.tsx';
import { SearchPage } from './pages/SearchPage.tsx';
import { AuthorizePage } from './pages/AuthorizePage.tsx';
import { AccountPage, ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage } from './pages/AccountPages.tsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (n, err) => !(err instanceof ApiError && err.status < 500) && n < 2,
    },
  },
});

function Home() {
  const { data, isLoading, error } = useSession();
  if (isLoading) return <div className="center muted">Loading…</div>;
  if (error || !data) return <Navigate to="/login" replace />;
  const first = data.workspaces[0];
  return <Navigate to={first ? `/w/${first.id}` : '/new'} replace />;
}

const router = createBrowserRouter([
  { path: '/', element: <Home /> },
  { path: '/login', element: <AuthPage mode="login" /> },
  { path: '/signup', element: <AuthPage mode="signup" /> },
  { path: '/invite/:token', element: <InvitePage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password/:token', element: <ResetPasswordPage /> },
  { path: '/verify-email/:token', element: <VerifyEmailPage /> },
  { path: '/account', element: <AccountPage /> },
  { path: '/new', element: <NewWorkspacePage /> },
  { path: '/oauth/authorize', element: <AuthorizePage /> },
  {
    path: '/w/:ws',
    element: <WorkspaceLayout />,
    children: [
      { index: true, element: <MyWork /> },
      { path: 'trash', element: <TrashPage /> },
      { path: 'l/:list', element: <ListPage /> },
      { path: 'inbox', element: <InboxPage /> },
      { path: 't/:key', element: <TaskKeyPage /> },
      { path: 'search', element: <SearchPage /> },
      {
        path: 'settings/members',
        lazy: async () => ({ Component: (await import('./pages/MembersPage.tsx')).MembersPage }),
      },
      {
        path: 'settings/roles',
        lazy: async () => ({ Component: (await import('./pages/RolesPage.tsx')).RolesPage }),
      },
      {
        path: 'settings/integrations',
        lazy: async () => ({ Component: (await import('./pages/IntegrationsPage.tsx')).IntegrationsPage }),
      },
      {
        path: 'settings/assistants',
        lazy: async () => ({ Component: (await import('./pages/AssistantsPage.tsx')).AssistantsPage }),
      },
      {
        path: 'settings/spaces/:space',
        lazy: async () => ({ Component: (await import('./pages/SpaceSettingsPage.tsx')).SpaceSettingsPage }),
      },
      { path: 's/:space', element: <SpaceOverviewPage /> },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
