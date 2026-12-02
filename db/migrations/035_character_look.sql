-- U2b (Kevin 2-12): character maken. Per character (player_profiles) het gekozen gezicht, kapsel, baard, huidkleur,
-- haarkleur en lengte als JSON, bijv. {"hair":"asset_...","skin":"#d9a47a","height":104}. NULL = het lichaam zoals het is.
-- De server bewaart alleen keuzes uit Instellingen > Character maken (zie character-look.js normalizeLook).
ALTER TABLE player_profiles ADD COLUMN look_json TEXT;
