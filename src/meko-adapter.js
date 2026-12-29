// Interface boundary for the Meko context layer.
//
// Retrieval rule fixed on 28 Dec 2026 from live gate evidence: a promoted
// precedent is stored and provably retrievable through knowledgebase_search,
// while context_search returned zero hits for it even after a day, because
// the context_search knowledge bucket applies an absolute distance cutoff
// that filtered the chunk. So the wiring, when it lands, must read:
//   promoted precedents  -> knowledgebase_search
//   private agent memory -> memory_search
//   context_search       -> gap detection and the conversation bucket only
// Nothing in this slice calls Meko, and nothing here claims a retrieval
// succeeded. Every method throws until the wiring slice implements it
// against the real datapack with quota discipline.

export const MEKO_RETRIEVAL_RULE = {
  promotedPrecedents: "knowledgebase_search",
  privateAgentMemory: "memory_search",
  contextSearchUse: "gap detection and conversation bucket only",
  neverClaim:
    "context_search retrieves promoted precedents, until proven on real build data",
};

export class MekoNotWiredError extends Error {
  constructor(method) {
    super(
      "Meko adapter method " +
        method +
        " is not wired in this slice. No Meko call was made.",
    );
    this.name = "MekoNotWiredError";
    this.code = "MEKO_NOT_WIRED";
    this.method = method;
  }
}

export class MekoAdapter {
  // TODO(wiring slice): query knowledgebase_search on the bonbook-contextcon
  // datapack, map hits back to precedent records, and return them with their
  // rerank scores so the packet can cite retrieval provenance. Do not route
  // this through context_search; see the retrieval rule above.
  async retrievePromotedPrecedents(_query) {
    throw new MekoNotWiredError("retrievePromotedPrecedents");
  }

  // TODO(wiring slice): query memory_search scoped to the agent, return
  // private learnings as non-governing context only. A private learning must
  // never be returned in a shape the engine could mistake for a precedent.
  async retrievePrivateMemory(_agentId, _query) {
    throw new MekoNotWiredError("retrievePrivateMemory");
  }

  // TODO(wiring slice): use context_search plus selflearning status to show
  // context gaps with search scores before and after the owner answers.
  async detectContextGaps(_query) {
    throw new MekoNotWiredError("detectContextGaps");
  }

  // TODO(wiring slice): store the decision packet as a Meko artifact and
  // return its content hash. Artifacts are content-addressed with no version
  // number, so packet naming and versioning stay ours to manage.
  async storeDecisionPacket(_packet) {
    throw new MekoNotWiredError("storeDecisionPacket");
  }
}
