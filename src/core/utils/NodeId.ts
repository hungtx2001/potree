/**
 * Process-wide id source for octree nodes.
 *
 * `LRU.items` is keyed by `node.id`, so ids must be unique across every node
 * implementation, not just within one class. Per-class static counters (the
 * pre-package layout) restarted at zero for POC, EPT/COPC and OctreeLoader
 * nodes, letting two clouds of different formats overwrite each other's LRU
 * entry. One shared counter keeps the key space disjoint.
 */
let nextId = 0;

export function nextNodeId(): number {
	return nextId++;
}
