import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApplicationOptions, ApplicationSummary, applicationSources } from "./ApplicationFields.jsx";
import { changeLanguage } from "./i18n/index.js";

it("reviews selected option labels and returns focus to the selected fields without submitting", () => {
  const submit = vi.fn(event => event.preventDefault());
  render(<form onSubmit={submit}>
    <label>Age<select name="age_group_code" defaultValue="internal_age">
      <option value="internal_age">Adult age group</option>
    </select></label>
    <label>Income<select name="income_band_code" defaultValue="internal_income">
      <option value="">Choose an option</option>
      <option value="internal_income">Illustrative group</option>
    </select></label>
    <ApplicationOptions label="Source" name="source_kind" choices={applicationSources} defaultValue="unknown" />
    <ApplicationSummary defaultOpen />
  </form>);
  const summary = screen.getByText("Review your application").closest("details");
  expect(summary).toHaveAttribute("open");
  expect(within(summary).getByText("Adult age group")).toBeInTheDocument();
  expect(within(summary).getByText("Illustrative group")).toBeInTheDocument();
  expect(summary).not.toHaveTextContent("internal_age");
  expect(summary).not.toHaveTextContent("internal_income");
  fireEvent.click(within(summary).getByRole("button", { name: "Edit Income group" }));
  expect(screen.getByLabelText("Income")).toHaveFocus();
  expect(summary).not.toHaveAttribute("open");

  const source = screen.getByRole("radio", { name: /Came directly/ });
  fireEvent.click(source);
  expect(source).toBeChecked();
  expect(source.value).toBe("direct");
  summary.open = true;
  fireEvent(summary, new Event("toggle"));
  fireEvent.click(within(summary).getByRole("button", { name: "Edit Source" }));
  expect(source).toHaveFocus();
  expect(submit).not.toHaveBeenCalled();
});

it("updates the review's empty income label when the language changes", async () => {
  try {
    await changeLanguage('en');
    render(<form><select aria-label="Income" name="income_band_code" defaultValue=""><option value="">Not provided</option></select>
      <ApplicationSummary defaultOpen /></form>);
    expect(screen.getByText('Not provided', { selector: 'dd' })).toBeInTheDocument();
    await changeLanguage('ms');
    expect(await screen.findByText('Tidak diberikan', { selector: 'dd' })).toBeInTheDocument();
  } finally {
    await changeLanguage('en');
  }
});
