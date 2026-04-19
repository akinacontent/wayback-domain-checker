"use client";

import { useRef, useState } from "react";
import * as XLSX from "xlsx";

type RowStatus = "pending" | "checking" | "done" | "failed" | "stopped";

type ResultRow = {
  domain: string;
  status: RowStatus;
  age: string;
  first: string;
  last: string;
  topic: string;
  snapshot: string;
  error?: string;
};

export default function HomePage() {
  const [input, setInput] = useState("");
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState(0);
  const [total, setTotal] = useState(0);

  const stopRef = useRef(false);

  function parseDomains(text: string): string[] {
    return text
      .split(/\r?\n|,|;|\t/)
      .map((x) => x.trim())
      .filter(Boolean);
  }

  function dedupeDomains(domains: string[]): string[] {
    return [...new Set(domains.map((d) => d.trim()).filter(Boolean))];
  }

  function updateRow(domain: string, patch: Partial<ResultRow>) {
    setRows((prev) =>
      prev.map((row) => (row.domain === domain ? { ...row, ...patch } : row))
    );
  }

  function markUnfinishedAsStopped() {
    setRows((prev) =>
      prev.map((row) => {
        if (row.status === "pending" || row.status === "checking") {
          return { ...row, status: "stopped" as RowStatus };
        }
        return row;
      })
    );
  }

  async function handleFileUpload(file: File) {
    const ext = file.name.toLowerCase();
    setError("");

    if (ext.endsWith(".txt") || ext.endsWith(".csv")) {
      const text = await file.text();
      const domains = dedupeDomains(parseDomains(text));
      setInput(domains.join("\n"));
      return;
    }

    if (ext.endsWith(".xlsx") || ext.endsWith(".xls")) {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const data = XLSX.utils.sheet_to_json<any[]>(firstSheet, { header: 1 });

      const values: string[] = [];
      for (const row of data) {
        for (const cell of row) {
          if (cell) values.push(String(cell));
        }
      }

      const domains = dedupeDomains(values);
      setInput(domains.join("\n"));
      return;
    }

    setError("Chỉ hỗ trợ TXT, CSV, XLSX");
  }

  async function checkOneDomain(domain: string): Promise<ResultRow> {
    const res = await fetch("/api/check", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ domains: [domain] }),
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data?.error || "Lỗi API");
    }

    const row = data?.results?.[0];
    if (!row) {
      throw new Error("Không có dữ liệu trả về");
    }

    return {
      domain: row.domain || domain,
      status: "done",
      age: String(row.age ?? ""),
      first: String(row.first ?? ""),
      last: String(row.last ?? ""),
      topic: String(row.topic ?? ""),
      snapshot: String(row.snapshot ?? ""),
    };
  }

  async function handleCheck() {
    if (loading) return;

    setError("");
    stopRef.current = false;

    const domains = dedupeDomains(parseDomains(input)).slice(0, 300);

    if (!domains.length) {
      setError("Nhập ít nhất 1 domain");
      return;
    }

    setLoading(true);
    setCompleted(0);
    setTotal(domains.length);
    setRows(
      domains.map((domain) => ({
        domain,
        status: "pending",
        age: "",
        first: "",
        last: "",
        topic: "",
        snapshot: "",
        error: "",
      }))
    );

    let cursor = 0;
    const concurrency = 4;

    async function worker() {
      while (!stopRef.current) {
        const currentIndex = cursor;
        if (currentIndex >= domains.length) return;
        cursor += 1;

        const domain = domains[currentIndex];
        updateRow(domain, { status: "checking", error: "" });

        try {
          const result = await checkOneDomain(domain);

          if (stopRef.current) return;

          updateRow(domain, {
            ...result,
            status: "done",
          });
        } catch (err: any) {
          updateRow(domain, {
            status: "failed",
            error: err?.message || "Check thất bại",
          });
        } finally {
          setCompleted((prev) => prev + 1);
        }
      }
    }

    try {
      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      if (stopRef.current) {
        markUnfinishedAsStopped();
      }
    } finally {
      setLoading(false);
    }
  }

  function handleStop() {
    stopRef.current = true;
  }

  function exportCsv() {
    if (!rows.length) return;

    const header = [
      "Domain",
      "Status",
      "Age",
      "First",
      "Last",
      "Topic",
      "Snapshot",
      "Error",
    ];

    const lines = [
      header.join(","),
      ...rows.map((r) =>
        [
          r.domain,
          r.status,
          r.age,
          r.first,
          r.last,
          r.topic,
          r.snapshot,
          r.error || "",
        ]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(",")
      ),
    ];

    const blob = new Blob([lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "wayback-results.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportXlsx() {
    if (!rows.length) return;

    const exportRows = rows.map((r) => ({
      Domain: r.domain,
      Status: r.status,
      Age: r.age,
      First: r.first,
      Last: r.last,
      Topic: r.topic,
      Snapshot: r.snapshot,
      Error: r.error || "",
    }));

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Wayback Results");
    XLSX.writeFile(wb, "wayback-results.xlsx");
  }

  function statusLabel(status: RowStatus) {
    switch (status) {
      case "pending":
        return "Chờ";
      case "checking":
        return "Đang check";
      case "done":
        return "Xong";
      case "failed":
        return "Lỗi";
      case "stopped":
        return "Đã dừng";
      default:
        return status;
    }
  }

  return (
    <main className="min-h-screen bg-white text-black p-7">
      <div className="max-w-7xl mx-auto space-y-6">
        <h1 className="text-3xl font-bold">Wayback Domain Checker</h1>

        <div className="space-y-4">
          <textarea
            className="w-full min-h-[220px] border rounded-2xl p-4 outline-none"
            placeholder="Mỗi dòng 1 domain&#10;example.com&#10;belajarcasino.co"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />

          <div className="flex flex-wrap gap-3 items-center">
            <label className="border rounded-xl px-4 py-2 cursor-pointer">
              Upload TXT / CSV / XLSX
              <input
                type="file"
                className="hidden"
                accept=".txt,.csv,.xlsx,.xls"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileUpload(file);
                }}
              />
            </label>

            <button
              onClick={handleCheck}
              disabled={loading}
              className="bg-black text-white px-5 py-2 rounded-xl disabled:opacity-60"
            >
              {loading ? "Đang check..." : "Check ngay"}
            </button>

            <button
              onClick={handleStop}
              disabled={!loading}
              className="border px-5 py-2 rounded-xl disabled:opacity-60"
            >
              Dừng
            </button>

            <button
              onClick={exportCsv}
              className="border px-5 py-2 rounded-xl"
            >
              Export CSV
            </button>

            <button
              onClick={exportXlsx}
              className="border px-5 py-2 rounded-xl"
            >
              Export XLSX
            </button>
          </div>

          {(loading || total > 0) && (
            <div className="space-y-2">
              <div className="text-sm">
                Tiến độ: {completed}/{total}
              </div>
              <div className="w-full h-3 bg-gray-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-black transition-all"
                  style={{
                    width: total ? `${(completed / total) * 100}%` : "0%",
                  }}
                />
              </div>
            </div>
          )}

          {error && <p className="text-red-600">{error}</p>}
        </div>

        <div className="overflow-x-auto border rounded-2xl">
          <table className="w-full text-sm">
            <thead className="bg-gray-100">
              <tr>
                <th className="text-left p-3">Domain</th>
                <th className="text-left p-3">Status</th>
                <th className="text-left p-3">Age</th>
                <th className="text-left p-3">First</th>
                <th className="text-left p-3">Last</th>
                <th className="text-left p-3">Topic</th>
                <th className="text-left p-3">Snapshot</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={`${row.domain}-${i}`} className="border-t align-top">
                  <td className="p-3">{row.domain}</td>
                  <td className="p-3">
                    <div>{statusLabel(row.status)}</div>
                    {row.error ? (
                      <div className="text-xs text-red-600 mt-1">{row.error}</div>
                    ) : null}
                  </td>
                  <td className="p-3">{row.age}</td>
                  <td className="p-3">{row.first}</td>
                  <td className="p-3">{row.last}</td>
                  <td className="p-3">{row.topic}</td>
                  <td className="p-3">
                    {row.snapshot ? (
                      <a
                        href={row.snapshot}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 underline"
                      >
                        Open
                      </a>
                    ) : (
                      ""
                    )}
                  </td>
                </tr>
              ))}

              {!rows.length && !loading && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-gray-500">
                    Chưa có dữ liệu
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}