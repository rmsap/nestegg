import type { CategoryChoice } from "../../lib/category-choices";

/** Native options under a heading for each group. */
export function CategoryOptions({ choices, value }: { choices: CategoryChoice[]; value: (choice: CategoryChoice) => string | number }) {
  return [...new Set(choices.map((choice) => choice.group))].map((group) => <optgroup key={group} label={group}>
    {choices.filter((choice) => choice.group === group).map((choice) => <option key={choice.id} value={value(choice)}>{choice.name}</option>)}
  </optgroup>);
}

/** The same, as options for the shared Select. */
export const categorySelectOptions = (choices: CategoryChoice[]) =>
  [...new Set(choices.map((choice) => choice.group))].flatMap((group) =>
    choices.filter((choice) => choice.group === group).map((choice) => ({ value: String(choice.id), label: choice.name, group })));
