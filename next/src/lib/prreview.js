// The review facts on a PR chip: the decision (approved, changes requested) is the chip's state; this adds the open review-thread count.
// The count comes from the live PR record (one GraphQL call the deriver already makes per open PR) and is only shown for a PR still open.
export const openThreads = pr => (pr && ['open', 'approved', 'changes'].includes(pr.state) && Number(pr.unresolvedThreads) > 0 ? Number(pr.unresolvedThreads) : 0);
export const threadsNote = pr => { const n = openThreads(pr); return n ? `${n} unresolved review thread${n === 1 ? '' : 's'}` : ''; };
export const reviewWord = state => (state === 'approved' ? 'approved' : state === 'changes' ? 'changes requested' : '');
