import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { useCreateCoverageArea } from "../api/hooks";
import type { GeoJsonPolygon } from "../api/types";

interface Vertex {
  x: number;
  y: number;
}

const CANVAS_W = 500;
const CANVAS_H = 340;
const LNG_MIN = -180;
const LNG_MAX = 180;
const LAT_MIN = -90;
const LAT_MAX = 90;

function canvasToGeo(x: number, y: number): [number, number] {
  const lng = LNG_MIN + (x / CANVAS_W) * (LNG_MAX - LNG_MIN);
  const lat = LAT_MAX - (y / CANVAS_H) * (LAT_MAX - LAT_MIN);
  return [parseFloat(lng.toFixed(5)), parseFloat(lat.toFixed(5))];
}

function buildPolygon(vertices: Vertex[]): GeoJsonPolygon | null {
  if (vertices.length < 3) return null;
  const coords = vertices.map((v) => canvasToGeo(v.x, v.y));
  coords.push(coords[0]);
  return { type: "Polygon", coordinates: [coords] };
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function NewCoverageArea() {
  const navigate = useNavigate();
  const createMutation = useCreateCoverageArea();
  const svgRef = useRef<SVGSVGElement>(null);

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [notes, setNotes] = useState("");
  const [vertices, setVertices] = useState<Vertex[]>([]);
  const [error, setError] = useState<string | null>(null);

  function handleNameChange(value: string) {
    setName(value);
    if (!slug) setSlug(slugify(value));
  }

  function handleCanvasClick(e: React.MouseEvent<SVGSVGElement>) {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setVertices((prev) => [...prev, { x, y }]);
  }

  function handleUndo() {
    setVertices((prev) => prev.slice(0, -1));
  }

  function handleClear() {
    setVertices([]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const polygon = buildPolygon(vertices);
    if (!polygon) {
      setError("Draw at least 3 points on the canvas to define the area.");
      return;
    }
    if (!name.trim() || !slug.trim()) {
      setError("Name and slug are required.");
      return;
    }
    try {
      const res = await createMutation.mutateAsync({ name: name.trim(), slug: slug.trim(), polygon, notes: notes || undefined });
      navigate(`/coverage-areas/${res.data.id}`);
    } catch (err: any) {
      setError(err.message ?? "Failed to create coverage area.");
    }
  }

  const closedPoints = vertices.length > 2 ? [...vertices, vertices[0]] : vertices;
  const pathD = closedPoints.length > 1
    ? "M " + closedPoints.map((v) => `${v.x} ${v.y}`).join(" L ")
    : "";

  return (
    <div>
      <div className="page-header">
        <h1>New Coverage Area</h1>
      </div>

      <form onSubmit={handleSubmit} style={{ maxWidth: 640 }}>
        <label>
          <span className="field-label">Name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
            required
            maxLength={200}
          />
        </label>

        <label>
          <span className="field-label">Slug</span>
          <input
            type="text"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            required
            pattern="^[a-z0-9-]+$"
            maxLength={100}
            placeholder="e.g. north-district"
          />
        </label>

        <label>
          <span className="field-label">Notes</span>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            maxLength={2000}
          />
        </label>

        <div style={{ marginBottom: 8 }}>
          <span className="field-label">Draw Polygon</span>
          <p style={{ fontSize: "0.85rem", color: "var(--muted, #666)", marginBottom: 6 }}>
            Click on the canvas to place vertices. The polygon closes automatically.
            Map is a simplified world projection (lon/lat).
          </p>
          <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
            <button type="button" className="small-btn" onClick={handleUndo} disabled={vertices.length === 0}>Undo</button>
            <button type="button" className="small-btn" onClick={handleClear} disabled={vertices.length === 0}>Clear</button>
          </div>
          <svg
            ref={svgRef}
            width={CANVAS_W}
            height={CANVAS_H}
            style={{ border: "1px solid #ccc", cursor: "crosshair", background: "#eef4fb", display: "block" }}
            onClick={handleCanvasClick}
          >
            <image
              href={`https://tile.openstreetmap.org/1/0/0.png`}
              x={0} y={0} width={CANVAS_W / 2} height={CANVAS_H / 2}
              style={{ imageRendering: "pixelated", opacity: 0.3 }}
            />
            {pathD && (
              <path d={pathD + (vertices.length > 2 ? " Z" : "")} fill="rgba(59,130,246,0.25)" stroke="#2563eb" strokeWidth={2} />
            )}
            {vertices.map((v, i) => (
              <circle key={i} cx={v.x} cy={v.y} r={5} fill="#2563eb" stroke="#fff" strokeWidth={2} />
            ))}
          </svg>
          {vertices.length > 0 && (
            <p style={{ fontSize: "0.8rem", color: "#555", marginTop: 4 }}>
              {vertices.length} vertices placed{vertices.length < 3 ? " (need at least 3)" : ""}
            </p>
          )}
        </div>

        {error && <p style={{ color: "red" }}>{error}</p>}

        <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
          <button type="submit" className="primary-btn" disabled={createMutation.isPending}>
            {createMutation.isPending ? "Saving..." : "Create Area"}
          </button>
          <button type="button" className="small-btn" onClick={() => navigate("/coverage-areas")}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
