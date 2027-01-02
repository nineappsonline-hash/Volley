"use client";

import { useMemo, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SortedOptions } from "@/components/ui/sorted-options";
import { useI18n } from "@/lib/i18n";
import {
  normalizeCountry,
  localizeCountry,
  COUNTRIES,
  venueGovernorateOptions,
  venueCityOptions,
  venueDistrictOptions,
  selectedVenueCity,
} from "@/lib/locations";
import type { Venue } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Option {
  value: string;
  label: string;
  search: string;
}

export interface PlaygroundLocationSelection {
  /** "all" or a normalized country key. */
  country: string;
  /** "all" or a stored governorate value. */
  governorate: string;
  /** "all" or a stored area/city value. */
  area: string;
}

const ALL = "all";

/**
 * Country → Governorate → City/area pickers used when creating a game. Options
 * come from the full location datasets just like the signup form (all
 * countries, and every governorate/city of the chosen one), with any stored
 * playground values appended so they stay selectable even if outside the lists.
 */
export function PlaygroundLocationFilters({
  venues,
  value,
  onChange,
}: {
  venues: Venue[];
  value: PlaygroundLocationSelection;
  onChange: (next: PlaygroundLocationSelection) => void;
}) {
  const { t, lang } = useI18n();
  const allLabel = t("games_playground_all");

  const countryOptions = useMemo<Option[]>(() => {
    const seen = new Set<string>();
    const list: Option[] = [
      { value: ALL, label: allLabel, search: allLabel.toLowerCase() },
    ];
    const add = (c: string) => {
      const key = normalizeCountry(c);
      if (seen.has(key)) return;
      seen.add(key);
      list.push({
        value: key,
        label: localizeCountry(key, lang),
        search: `${key} ${localizeCountry(key, lang)}`.toLowerCase(),
      });
    };
    for (const c of COUNTRIES) add(c);
    venues.forEach((v) => v.country && add(v.country));
    return list;
  }, [venues, lang, allLabel]);

  const governorateOptions = useMemo<Option[]>(() => [
    { value: ALL, label: allLabel, search: allLabel.toLowerCase() },
    ...venueGovernorateOptions(venues, value.country, lang),
  ], [venues, value.country, lang, allLabel]);

  const areaOptions = useMemo<Option[]>(() => [
    { value: ALL, label: allLabel, search: allLabel.toLowerCase() },
    ...venueCityOptions(venues, value.country, value.governorate, lang),
  ], [venues, value.country, value.governorate, lang, allLabel]);

  const city = selectedVenueCity(venues, value.country, value.governorate, value.area);
  const districts = venueDistrictOptions(venues, value.country, value.governorate, city, lang);

  return (
    <div className="space-y-3">
      <FilterCombobox
        label={t("games_playground_country")}
        value={value.country}
        options={countryOptions}
        onSelect={(v) =>
          onChange({ country: v, governorate: ALL, area: ALL })
        }
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FilterCombobox
          label={t("games_playground_governorate")}
          value={value.governorate}
          options={governorateOptions}
          onSelect={(v) => onChange({ ...value, governorate: v, area: ALL })}
        />
        <FilterCombobox
          label={lang === "ar" ? "المدينة / المنطقة" : "City / area"}
          value={city}
          options={areaOptions}
          onSelect={(v) => onChange({ ...value, area: v })}
        />
      </div>
      {districts.length > 0 && <FilterCombobox
        label={lang === "ar" ? "الحي (اختياري)" : "District (optional)"}
        value={value.area === city ? city : value.area}
        options={[{ value: city, label: allLabel, search: allLabel.toLowerCase() }, ...districts]}
        onSelect={area => onChange({ ...value, area })}
      />}
    </div>
  );
}

function FilterCombobox({
  label,
  value,
  options,
  onSelect,
}: {
  label: string;
  value: string;
  options: Option[];
  onSelect: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filtered = query
    ? options.filter((o) => o.search.includes(query.toLowerCase()))
    : options;

  const select = (v: string) => {
    onSelect(v);
    setOpen(false);
    setQuery("");
  };

  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="h-9 w-full justify-between font-normal"
          >
            <span dir="auto" className="truncate text-start">
              {(options.find((o) => o.value === value)?.label ?? value) ||
                label}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          collisionPadding={12}
          className="w-[var(--radix-popover-trigger-width)] overflow-hidden p-0"
        >
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={label}
            className="h-9 rounded-none border-0 border-b focus-visible:ring-0"
            dir="auto"
          />
          <div className="max-h-[min(22rem,60dvh)] overscroll-contain overflow-auto p-1">
            <SortedOptions>
              {filtered.length === 0 ? (
                <button
                  type="button"
                  onClick={() => select(query)}
                  className="w-full rounded-sm px-3 py-2 text-start text-sm"
                  dir="auto"
                >
                  {query || label}
                </button>
              ) : (
                filtered.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    onClick={() => select(o.value)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-sm px-3 py-2 text-sm hover:bg-accent focus:outline-none focus:bg-accent",
                      value === o.value && "bg-accent",
                    )}
                    dir="auto"
                  >
                    <span className="truncate">{o.label}</span>
                    {value === o.value && (
                      <Check className="h-4 w-4 shrink-0 opacity-70" />
                    )}
                  </button>
                ))
              )}
            </SortedOptions>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}