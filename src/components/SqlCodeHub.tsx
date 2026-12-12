import { useEffect, useState } from 'react';
import { Check, Copy, Database, Download } from 'lucide-react';
import type { SqlMigrationArtifact } from '../types.ts';
import { apiClient } from '../lib/apiClient.ts';

export function SqlCodeHub() {
  const [artifacts, setArtifacts] = useState<SqlMigrationArtifact[]>([]);
  const [activeFile, setActiveFile] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiClient
      .getSqlMigrations()
      .then((res) => {
        setArtifacts(res.artifacts);
        if (res.artifacts.length > 0) setActiveFile(res.artifacts[0].filename);
      })
      .finally(() => setLoading(false));
  }, []);

  const current = artifacts.find((a) => a.filename === activeFile) ?? artifacts[0];

  const handleCopy = async () => {
    if (!current) return;
    await navigator.clipboard.writeText(current.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = (artifact: SqlMigrationArtifact) => {
    const blob = new Blob([artifact.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = artifact.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadAllSql = () => {
    const sqlOnly = artifacts
      .filter((a) => a.filename.endsWith('.sql'))
      .map((a) => `-- >>> FILE: ${a.filename}\n${a.content}`)
      .join('\n\n');
    const blob = new Blob([sqlOnly], { type: 'text/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'balseva_complete_supabase_schema.sql';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return <div className="h-96 animate-pulse rounded-2xl border border-slate-200 bg-white" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
            <Database className="h-4 w-4" aria-hidden="true" />
            <span>Supabase PostgreSQL Migration &amp; RLS Package</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">
            Ready-to-Run SQL Database Scripts
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Copy or download these SQL scripts and run them in your Supabase SQL Editor in order
            (001 → 002 → 003). Includes all 12 tables, UUID keys, indexes, Row Level Security
            policies, and atomic IST token generation.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadAllSql}
          className="flex min-h-[46px] items-center gap-2 rounded-xl bg-emerald-800 px-5 text-sm font-semibold text-white hover:bg-emerald-900 whitespace-nowrap shrink-0"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>Download Combined SQL</span>
        </button>
      </div>

      {/* File Selector Tabs */}
      <div className="flex flex-wrap gap-2">
        {artifacts.map((art) => (
          <button
            key={art.filename}
            type="button"
            onClick={() => {
              setActiveFile(art.filename);
              setCopied(false);
            }}
            className={`min-h-[42px] rounded-xl border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              current?.filename === art.filename
                ? 'border-emerald-800 bg-emerald-800 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300'
            }`}
          >
            {art.filename}
          </button>
        ))}
      </div>

      {current && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-slate-900">{current.title}</h2>
              <p className="mt-0.5 text-xs text-slate-600">{current.description}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Code'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownload(current)}
                className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download</span>
              </button>
            </div>
          </div>

          <pre className="font-mono-tabular max-h-[600px] overflow-auto bg-slate-950 p-5 text-xs leading-relaxed text-emerald-100">
            <code>{current.content}</code>
          </pre>
        </section>
      )}
    </div>
  );
}
