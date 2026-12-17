import type { CSSProperties, ReactNode } from "react";

export interface Column {
  key: string;
  header: ReactNode;
  width?: string;
  /** "right" aligns to the trailing edge (the left in right-to-left languages). */
  align?: "left" | "right";
}

/** Card-framed table with the design's header/row styling. Rows are rendered by the caller. */
export function DataTable({
  columns,
  children,
  minWidth,
  compact,
  empty,
  style,
}: {
  columns: Column[];
  children: ReactNode;
  minWidth?: number;
  compact?: boolean;
  empty?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div className="kv-table-wrap" style={style}>
      <table className={compact ? "kv-table kv-table--compact" : "kv-table"} style={{ minWidth }}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" style={{ width: c.width, textAlign: c.align === "right" ? "end" : "start" }}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
      {empty ? <div className="kv-table-empty">{empty}</div> : null}
    </div>
  );
}
