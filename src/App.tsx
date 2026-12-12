import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useEffect } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { ConfirmHost } from "./components/ConfirmDialog.tsx";
import { useSession } from "./lib/auth.ts";
import { watchNotifications } from "./lib/notifications.ts";
import { supabaseConfigured } from "./lib/supabase.ts";
import { EditorPage } from "./pages/Editor.tsx";
import { EmbedPage } from "./pages/Embed.tsx";
import { HomePage } from "./pages/Home.tsx";
import { LoginPage } from "./pages/Login.tsx";
import { NotFoundPage } from "./pages/NotFound.tsx";

function SetupNeeded() {
   return (
      <div className="center">
         <div>
            <h2>Supabase isn't configured</h2>
            <p className="muted">
               Copy <code>.env.example</code> to <code>.env.local</code>, fill in <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>, then restart.
            </p>
         </div>
      </div>
   );
}

export function App() {
   const session = useSession();
   // One live notification feed for the signed-in person, shared by every bell in the app.
   const userId = session?.user.id ?? null;
   useEffect(() => {
      if (supabaseConfigured && session !== undefined) watchNotifications(userId);
   }, [userId, session === undefined]);
   if (!supabaseConfigured) return <SetupNeeded />;
   if (session === undefined) return <div className="center muted">Loading…</div>;
   return (
      <TooltipProvider>
         <BrowserRouter>
            {session ? (
               <Routes>
                  <Route path="/" element={<HomePage />} />
                  <Route path="/f/:id" element={<EditorPage />} />
                  <Route path="/e/:id" element={<EmbedPage />} />
                  <Route path="*" element={<NotFoundPage />} />
               </Routes>
            ) : (
               <Routes>
                  <Route path="/" element={<LoginPage />} />
                  {/* A diagram shared by link opens without an account; others ask to sign in to request access. */}
                  <Route path="/f/:id" element={<EditorPage />} />
                  <Route path="/e/:id" element={<EmbedPage />} />
                  <Route path="*" element={<NotFoundPage />} />
               </Routes>
            )}
            <Toaster />
            <ConfirmHost />
         </BrowserRouter>
      </TooltipProvider>
   );
}
