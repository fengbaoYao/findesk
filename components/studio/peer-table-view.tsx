"use client";

import { useMemo, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { normalizeStudioInlineCitations } from "../../lib/studio-citations";
import t from "./studio.module.css";

export type TableColumnSpec = {
  key: string;
  label: string;
  align?: "left" | "right";
};

export type TableArtifactContent = {
  title: string;
  columns: TableColumnSpec[];
  rows: Array<Record<string, string | number>>;
  footnote?: string;
};

function escapeCsvCell(raw: string | number | undefined): string {
  const str = raw == null ? "" : String(raw);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function tableContentToCsv(content: TableArtifactContent): string {
  const header = content.columns.map((c) => escapeCsvCell(c.label)).join(",");
  const lines = content.rows.map((row) =>
    content.columns.map((c) => escapeCsvCell(row[c.key])).join(","),
  );
  return "\uFEFF" + [header, ...lines].join("\r\n");
}

export function PeerTableView({ content }: { content: TableArtifactContent }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");

  const columns = useMemo<ColumnDef<Record<string, string | number>>[]>(
    () =>
      content.columns.map((col) => ({
        id: col.key,
        accessorFn: (row) => row[col.key] ?? "—",
        header: () => col.label,
        cell: (info) => {
          const val = info.getValue<string | number>();
          return <span>{typeof val === "string" ? normalizeStudioInlineCitations(val) : val}</span>;
        },
        meta: { align: col.align ?? "left" },
      })),
    [content.columns],
  );

  const table = useReactTable({
    data: content.rows,
    columns,
    state: { sorting, globalFilter },
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });

  return (
    <div className={t.tableWrap}>
      <div className={t.tableTopBar}>
        <strong className={t.tableTitle}>{content.title}</strong>
        <input
          className={t.tableSearch}
          value={globalFilter}
          onChange={(e) => setGlobalFilter(e.target.value)}
          placeholder="筛选行内容…"
          aria-label="筛选表格行"
        />
      </div>

      <div className={t.tableScroll}>
        <table className={t.dataTable}>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => {
                  const sorted = header.column.getIsSorted();
                  const align = (header.column.columnDef.meta as { align?: string } | undefined)?.align;
                  return (
                    <th
                      key={header.id}
                      data-align={align}
                      onClick={header.column.getToggleSortingHandler()}
                      title="点击按该列排序"
                    >
                      <span className={t.thInner}>
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        <span className={t.sortMark}>
                          {sorted === "asc" ? "▲" : sorted === "desc" ? "▼" : "↕"}
                        </span>
                      </span>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={content.columns.length} className={t.tableEmpty}>
                  无匹配行
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => (
                <tr key={row.id}>
                  {row.getVisibleCells().map((cell) => {
                    const align = (cell.column.columnDef.meta as { align?: string } | undefined)?.align;
                    return (
                      <td key={cell.id} data-align={align}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {content.footnote && <p className={t.infoCaveat}>口径说明：{normalizeStudioInlineCitations(content.footnote)}</p>}
    </div>
  );
}
