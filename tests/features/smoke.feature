@setup
Feature: Smoke test
  Proves the BDD pipeline works: Cucumber runs, the API starts in memory, CI reports the result.
  Not a requirement, so it has no REQ tag.

  Scenario: API reports healthy
    When I call GET /health
    Then the response status is 200
