import { forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';
import { useCallback, useEffect, useRef, useState } from 'react';


// Force-directed layout for Graph View, on d3-force: nodes repel each
// other (Barnes-Hut, so a few thousand notes stay smooth), linked pairs
// attract along a spring, and everything is pulled gently toward the
// centre. It is ticked by hand from requestAnimationFrame and stops once
// alpha has decayed, so it does not burn CPU after settling.
// Positions live in a ref (not React state) since they change every frame;
// `bump` only triggers the re-render. `pos` maps id -> the d3 node object
// (GraphView reads and, while dragging, writes its x/y).
// `forces` are GraphView's sliders. `repel` and `linkStrength` keep the
// scale of the hand-written simulation this replaced (d3's repulsion falls
// off with distance, not distance squared; REPEL_SCALE and REPEL_REACH were
// picked so a graph settles to about the same size as before).
const REPEL_SCALE = 100;
const REPEL_REACH = 300;
const DEFAULT_FORCES = { repel: 2400, linkStrength: 0.02, linkDistance: 95, center: 0.012 };

function useForceGraph(nodeIds, edgeList, width, height, forces = DEFAULT_FORCES) {
  const stateRef = useRef({ pos: new Map(), pinned: new Set() });
  const alphaRef = useRef(1);
  const forcesRef = useRef(forces);
  forcesRef.current = forces;
  const rafRef = useRef(null);
  const stepRef = useRef(null);
  const [, bump] = useState(0);

  // Seed any node that doesn't have a position yet in a ring around the
  // center (so new nodes don't all stack at the origin and fling apart on
  // the first tick), and drop stale entries for nodes that no longer exist.
  useEffect(() => {
    const { pos, pinned } = stateRef.current;
    const idSet = new Set(nodeIds);
    nodeIds.forEach((id, i) => {
      if (!pos.has(id)) {
        const angle = (i / Math.max(1, nodeIds.length)) * Math.PI * 2;
        const r = Math.min(width, height) * 0.32;
        pos.set(id, { id, x: width / 2 + Math.cos(angle) * r, y: height / 2 + Math.sin(angle) * r, vx: 0, vy: 0 });
      }
    });
    Array.from(pos.keys()).forEach((id) => {
      if (!idSet.has(id)) {
        pos.delete(id);
        pinned.delete(id);
      }
    });
    alphaRef.current = 1;
  }, [nodeIds, width, height]);

  useEffect(() => {
    let cancelled = false;
    const { pos, pinned } = stateRef.current;
    const nodes = nodeIds.map((id) => pos.get(id)).filter(Boolean);
    const links = edgeList.filter(([s, t]) => pos.has(s) && pos.has(t)).map(([s, t]) => ({ source: pos.get(s), target: pos.get(t) }));
    const link = forceLink(links);
    const charge = forceManyBody().theta(0.9).distanceMax(REPEL_REACH);
    const cx = forceX(width / 2);
    const cy = forceY(height / 2);
    const sim = forceSimulation(nodes).stop().velocityDecay(0.2).alphaDecay(0.015).alphaMin(0).force('link', link).force('charge', charge).force('x', cx).force('y', cy);

    function step() {
      if (cancelled) return;
      if (alphaRef.current <= 0.008) {
        rafRef.current = null;
        return;
      }
      const f = forcesRef.current;
      // d3 splits a spring's pull between its two ends; the old one applied it to both.
      link.distance(f.linkDistance).strength(f.linkStrength * 2);
      charge.strength(-f.repel / REPEL_SCALE);
      cx.strength(f.center);
      cy.strength(f.center);
      // A pinned (dragged) node stays where GraphView last put it.
      nodes.forEach((n) => {
        const pin = pinned.has(n.id);
        n.fx = pin ? n.x : null;
        n.fy = pin ? n.y : null;
      });
      sim.alpha(alphaRef.current).tick();
      alphaRef.current = sim.alpha();
      bump((n) => n + 1);
      rafRef.current = requestAnimationFrame(step);
    }
    stepRef.current = step;
    rafRef.current = requestAnimationFrame(step);
    return () => {
      cancelled = true;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      stepRef.current = null;
    };
  }, [nodeIds, edgeList, width, height]);

  // Raises the simulation's temperature and (re)starts the animation loop
  // if it had already settled — called on drag, filter changes, and the
  // manual "re-run layout" button.
  const wake = useCallback((amount = 0.3) => {
    alphaRef.current = Math.max(alphaRef.current, amount);
    if (!rafRef.current && stepRef.current) rafRef.current = requestAnimationFrame(stepRef.current);
  }, []);

  return { pos: stateRef.current.pos, pinned: stateRef.current.pinned, wake };
}

export { useForceGraph, DEFAULT_FORCES };
