-- Kostuum K1b (Kevin 11-12): knop Hoofddeksel tonen in Uitrusting (C), zoals in ESO. 1 = de speler verbergt zijn helm,
-- muts en de kap van zijn outfit (andere spelers zien dat ook). De pantser van de helm telt gewoon mee.
ALTER TABLE player_profiles ADD COLUMN hide_headwear INTEGER NOT NULL DEFAULT 0;
