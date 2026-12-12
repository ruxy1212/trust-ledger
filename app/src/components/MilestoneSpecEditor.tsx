"use client";

export function MilestoneSpecEditor({
  milestoneCount,
  milestoneDescriptions,
  onCountChange,
  onDescriptionChange,
}: {
  milestoneCount: number;
  milestoneDescriptions: string[];
  onCountChange: (count: number) => void;
  onDescriptionChange: (index: number, value: string) => void;
}) {
  return (
    <>
      <label className="flex flex-col gap-2 text-sm text-alter-secondary">
        Number of milestones (1–10)
        <input
          type="number"
          min={1}
          max={10}
          value={milestoneCount}
          onChange={(e) => onCountChange(Number(e.target.value))}
          className="rounded-md border border-border bg-elevated px-3 py-2 font-mono text-alter-primary outline-none focus-visible:border-primary"
        />
      </label>

      <div className="flex flex-col gap-2">
        <label className="text-sm text-alter-secondary">
          Milestone scope specifications
        </label>
        <div className="flex flex-col gap-2">
          {milestoneDescriptions.map((desc, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <span className="font-mono text-xs text-alter-muted w-6">#{idx + 1}</span>
              <input
                type="text"
                maxLength={100}
                value={desc}
                onChange={(e) => onDescriptionChange(idx, e.target.value)}
                placeholder={`Requirements for milestone #${idx + 1} (max 100 chars)`}
                className="w-full rounded-md border border-border bg-elevated px-3 py-2 text-sm text-alter-primary outline-none focus-visible:border-primary"
              />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
