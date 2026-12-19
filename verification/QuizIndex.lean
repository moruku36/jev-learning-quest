/-
  One bucket of the ordered quiz index. Creating all buckets in parallel
  during one pass does not change the transition for any given key.
  Theorems cover the list model; test_quiz_index.js checks the JS wiring
  and shipped catalog. No timing, network, or storage properties follow.
-/
namespace QuizIndex

def appendIf {α : Type} (p : α → Bool) (acc : List α) (row : α) : List α :=
  if p row then acc ++ [row] else acc

theorem stableBucket {α : Type} (p : α → Bool) (rows acc : List α) :
    rows.foldl (appendIf p) acc = acc ++ rows.filter p := by
  induction rows generalizing acc with
  | nil => simp
  | cons x xs ih =>
    cases h : p x <;> simp [List.foldl, List.filter, appendIf, h, ih, List.append_assoc]

theorem groupedExamBucket {α : Type} (exam group : α → Bool) (rows : List α) :
    (rows.filter exam).filter group = rows.filter (fun row => exam row && group row) := by
  induction rows with
  | nil => rfl
  | cons x xs ih =>
    cases he : exam x <;> cases hg : group x <;>
      simp [List.filter, he, hg, ih]

theorem rankedPoolWithoutReordering {α : Type}
    (p : α → Bool) (rows : List α) (n : Nat) :
    (rows.foldl (appendIf p) []).take n = (rows.filter p).take n := by
  rw [stableBucket]
  rfl

example : ([3, 1, 4, 1, 2] : List Nat).foldl (appendIf (· == 1)) [] = [1, 1] := by decide
example : ([3, 1, 4, 1, 2] : List Nat).foldl (appendIf (· == 1)) [] ≠ [1] := by decide
#print axioms stableBucket
#print axioms groupedExamBucket
#print axioms rankedPoolWithoutReordering
end QuizIndex
