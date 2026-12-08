# Sample analysis module invoked from MainText.qmd via source("R/analyze.R")
# Uses base R only so it runs in any clean R environment with zero extra packages.

generate_cohort_data <- function() {
  years <- 2015:2025
  emissions_mt <- c(5.28, 5.17, 5.13, 5.28, 5.14, 4.58, 4.90, 4.96, 4.81, 4.76, 4.69)
  data.frame(
    year = years,
    emissions_mt = emissions_mt,
    index_2015 = round(emissions_mt / emissions_mt[1] * 100, 1)
  )
}

compute_summary <- function(df) {
  list(
    n_years = nrow(df),
    start_year = min(df$year),
    end_year = max(df$year),
    mean_emissions = round(mean(df$emissions_mt), 2),
    peak_emissions = max(df$emissions_mt),
    peak_year = df$year[which.max(df$emissions_mt)],
    latest_emissions = df$emissions_mt[nrow(df)],
    pct_change = round((df$emissions_mt[nrow(df)] - df$emissions_mt[1]) / df$emissions_mt[1] * 100, 1)
  )
}
