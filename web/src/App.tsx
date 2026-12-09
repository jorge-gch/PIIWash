export function App() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center px-6 py-12">
      <header className="space-y-3">
        <span className="inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
          100% Local · Zero-Server
        </span>
        <h1 className="text-3xl font-semibold tracking-tight text-white">PIIWash</h1>
        <p className="max-w-2xl text-sm text-slate-300">
          Entorno web inicializado con React, TypeScript, Vite y Tailwind CSS. El motor de
          anonimización en Rust + WebAssembly se integrará en las siguientes fases.
        </p>
      </header>
    </main>
  );
}
