/* The rule options (0.8.0 slice 5): one line for each, in the order of the Rules tab.
 *
 * X(NAME, id, heading, key, values, first, label)
 *   NAME     RULE_<NAME> (rules.h) and OPT_RULE_<NAME> (options.h)
 *   id       the byte of the save part (rules.c), 0 to 127. Fixed for ever: never change or use an id again.
 *            24 is reserved: the row of a loan protection, which the original does not have.
 *   heading  an index into the headings of rules.c
 *   key      the line of settings.txt, the default of a new game
 *   values   "off|on", or the words of a rule option with levels, the default (off) first
 *   first    the saved value of the second word; the next words follow on (0 is always off)
 *   label    the text of the Rules tab and of the comment in settings.txt */
#define RULE_LIST(X) \
    X(NO_UNPROTECTED,       1, 0, "no_unprotected_contracts", "off|on", 1, "No unprotected contracts") \
    X(HIDE_BIDS,            2, 0, "hide_private_bids",        "off|on", 1, "Hide private bids") \
    X(NO_FOREIGN_LIMITS,    3, 0, "no_foreign_limits",        "off|on", 1, "No foreign player limits") \
    X(NO_WORK_PERMITS,      4, 0, "no_work_permits",          "off|on", 1, "No work permits") \
    X(YOUNG_ACCEPT,         5, 0, "young_players_accept",     "off|on", 1, "Under-18s consider offers") \
    X(FEWER_REJECTIONS,     6, 0, "fewer_rejections",         "off|on", 1, "Fewer rejected offers") \
    X(WAGE_ASKED,           7, 0, "players_ask_wanted_wage",  "off|on", 1, "Players ask for the wage they want") \
    X(HALF_SIGNING_FEES,    8, 0, "half_signing_fees",        "off|on", 1, "Half signing-on fees") \
    X(NO_NATION_BIAS,       9, 0, "no_budget_nation_bias",    "off|on", 1, "No nation bias in transfer budgets") \
    X(FAR_FUTURE_TRANSFERS, 10, 0, "far_future_transfers",    "off|on", 1, "Future transfers further ahead") \
    X(JANUARY_CL,           11, 0, "january_transfers_cl",    "off|on", 1, "January signings in Champions League") \
    X(SHORT_FA_APPEAL,      12, 0, "short_fa_appeals",        "off|on", 1, "Shorter time limit for FA appeals") \
    X(NON_EU_LOANS,         20, 1, "non_eu_loans",            "off|on", 1, "Loans of non-EU players") \
    X(NO_EU_LOAN_RULE,      21, 1, "no_eu_loan_rule",         "off|on", 1, "No EU-only rule for loans") \
    X(MORE_LOANS,           22, 1, "more_loans",              "off|2|3|4|5|6|7|8|9", 2, "More loans per club") \
    X(NO_LOAN_4_MONTHS,     23, 1, "no_loan_4_month_limit",   "off|on", 1, "No 4-month limit for loans") \
    X(LOANS_IN_EUROPE,      25, 1, "loans_in_europe",         "off|on", 1, "Loan players in European cups") \
    X(LOAD_ALL_PLAYERS,     30, 2, "load_all_players",        "off|on", 1, "Load every player") \
    X(REGEN_FIXES,          31, 2, "regen_fixes",             "off|on", 1, "Regen fixes") \
    X(NO_MASKING,           32, 2, "no_attribute_masking",    "off|on", 1, "No attribute masking") \
    X(ANY_AGE,              33, 2, "players_of_any_age",      "off|on", 1, "Very young and older players") \
    X(RETIREMENTS,          34, 2, "retirements",             "off|fewer|none", 1, "Retirements") \
    X(MANAGERS_RETIRE_LATER, 35, 2, "managers_retire_later",  "off|on", 1, "Managers retire later") \
    X(REGEN_STRONG_NATIONS, 36, 2, "regens_strong_nations",   "off|on", 1, "Older regens in stronger nations") \
    X(MORE_REGENS,          37, 2, "more_regens",             "off|1.3|1.5|1.9", 1, "More regens at a new game") \
    X(BRAZIL_COMMON_NAMES,  38, 2, "brazil_common_names",     "off|on", 1, "Common names for Brazilian regens") \
    X(B_TEAM_50,            39, 2, "b_team_clubs_50",         "off|on", 1, "Clubs with B teams load 50 players") \
    X(NO_POSITION_COMPLAINTS, 40, 2, "no_position_complaints", "off|on", 1, "No complaints about a new position") \
    X(REAL_PLAYERS,         41, 2, "real_new_players",        "off|on", 1, "Real new players") \
    X(SQUAD_LIMIT,          42, 2, "squad_size_limit",        "off|60|75", 1, "Squad size limit of your club") \
    X(JOBS_ABROAD,          50, 3, "easier_jobs_abroad",      "off|on", 1, "Easier jobs abroad") \
    X(POTENTIAL_GROWS,      51, 3, "manager_potential_grows", "off|on", 1, "Manager potential grows") \
    X(MANAGE_ANY_TEAM,      52, 3, "manage_any_team",         "off|on", 1, "Manage any team") \
    X(CREATIVITY_MARKING,   60, 4, "creativity_marking_fix",  "off|on", 1, "Creativity and marking fixes") \
    X(FITNESS,              61, 4, "fitness_fix",             "off|on", 1, "More real fitness") \
    X(KEEPERS,              62, 4, "goalkeeper_fix",          "off|on", 1, "Handling and reflexes less linked") \
    X(INFLATION,            70, 5, "inflation",               "off|on", 1, "Inflation") \
    X(FIRST_SEASON_TICKETS, 71, 5, "first_season_tickets",    "off|on", 1, "First-season ticket money")
