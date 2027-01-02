"use client";
import { SortedOptions } from "@/components/ui/sorted-options";

import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  COUNTRIES,
  COUNTRIES_AR,
  governorateName,
  cityName,
  parentCityName,
  cityDistrictOptions,
  venueGovernorateOptions,
  venueCityOptions,
  normalizeCountry,
} from "@/lib/locations";

const OTHER = "__other__";

interface Option {
  value: string;
  label: string;
  search: string;
}

interface LocationFieldsProps {
  country: string;
  governorate: string;
  city: string;
  onCountryChange: (v: string) => void;
  onGovernorateChange: (v: string) => void;
  onCityChange: (v: string) => void;
  governorateLabel?: string;
  cityLabel?: string;
  filterMode?: boolean;
}

/**
 * Country → Governorate → City as linked, type-to-search dropdowns. Options are
 * shown in the active UI language; "Other" falls back to a free-text input.
 */
export function LocationFields({
  country,
  governorate,
  city,
  onCountryChange,
  onGovernorateChange,
  onCityChange,
  governorateLabel,
  cityLabel,
  filterMode = false,
}: LocationFieldsProps) {
  const { t, lang } = useI18n();
  // Existing values can be stored in either language. Keep the actual value
  // stable while translating labels and allowing searches in both scripts.
  const stateOptions = venueGovernorateOptions([], country, lang);
  const cityOptions = governorate ? venueCityOptions([], country, governorate, lang) : [];
  const selectedState = governorateName(country, governorate, lang).value;
  const selectedPlace = cityName(country, governorate, city, lang).value;
  const selectedCity = parentCityName(country, governorate, city, lang).value;
  const districts = cityDistrictOptions(country, governorate, selectedCity, lang);

  const allOption = { value: "", label: t("games_playground_all"), search: t("games_playground_all").toLowerCase() };

  // Manual entry is an explicit choice; empty locations still show a picker.
  const [govManual, setGovManual] = useState(false);
  const [cityManual, setCityManual] = useState(false);

  const handleCountry = (v: string) => {
    onCountryChange(v);
    onGovernorateChange("");
    onCityChange("");
    setGovManual(false);
    setCityManual(false);
  };

  const handleGovernorate = (v: string) => {
    if (v === OTHER) {
      setGovManual(true);
      return;
    }
    onGovernorateChange(v);
    onCityChange("");
    setGovManual(false);
    setCityManual(false);
  };

  const handleCity = (v: string) => {
    if (v === OTHER) {
      setCityManual(true);
      return;
    }
    onCityChange(v);
    setCityManual(false);
  };

  return (
    <div className="space-y-4">
      <CountryField country={country} onCountryChange={handleCountry} filterMode={filterMode} />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>{governorateLabel ?? t("signup_governorate")}</Label>
          {govManual ? (
            <Input
              value={governorate}
              onChange={(e) => onGovernorateChange(e.target.value)}
              placeholder={t("signup_governorate")}
              dir="auto"
            />
          ) : (
            <LocationCombobox
              value={selectedState}
              options={[...(filterMode ? [allOption] : []), ...stateOptions, otherOption(t("common_other"))]}
              placeholder={t("signup_governorate")}
              onSelect={handleGovernorate}
            />
          )}
        </div>

        <div className="space-y-2">
          <Label>{cityLabel ?? t("signup_city")}</Label>
          {cityManual ? (
            <Input
              value={city}
              onChange={(e) => onCityChange(e.target.value)}
              placeholder={t("signup_city")}
              dir="auto"
            />
          ) : (
            <LocationCombobox
              value={selectedCity}
              options={[...(filterMode ? [allOption] : []), ...cityOptions, otherOption(t("common_other"))]}
              placeholder={t("signup_city")}
              onSelect={handleCity}
            />
          )}
        </div>
      </div>
      {!cityManual && districts.length > 0 && (
        <div className="space-y-2">
          <Label>{lang === "ar" ? "الحي (اختياري)" : "District (optional)"}</Label>
          <LocationCombobox
            value={selectedPlace}
            options={[{ value: selectedCity, label: filterMode ? t("games_playground_all") : (lang === "ar" ? "غير محدد" : "Not specified"), search: lang === "ar" ? "كل المناطق غير محدد" : "all not specified" }, ...districts]}
            placeholder={lang === "ar" ? "الحي" : "District"}
            onSelect={onCityChange}
          />
        </div>
      )}
    </div>
  );
}

function otherOption(label: string): Option {
  return { value: OTHER, label, search: `other ${label}`.toLowerCase() };
}

/** Standalone Country picker (type-to-search, localized) — used on its own for member signup. */
export function CountryField({
  country,
  onCountryChange,
  filterMode = false,
}: {
  country: string;
  onCountryChange: (v: string) => void;
  filterMode?: boolean;
}) {
  const { t, lang } = useI18n();
  const isArabicLocale = lang === "ar";

  const countryOptions: Option[] = COUNTRIES.map((en) => {
    const ar = COUNTRIES_AR[en] ?? en;
    const name = isArabicLocale ? ar : en;
    return { value: en, label: name, search: `${en} ${ar}`.toLowerCase() };
  });

  return (
    <div className="space-y-2">
      <Label>{t("signup_country")}</Label>
      <LocationCombobox
        value={normalizeCountry(country)}
        options={filterMode ? [{ value: "", label: t("games_all_countries"), search: t("games_all_countries").toLowerCase() }, ...countryOptions] : countryOptions}
        placeholder={t("signup_country")}
        onSelect={onCountryChange}
      />
    </div>
  );
}

function LocationCombobox({
  value,
  options,
  placeholder,
  onSelect,
}: {
  value: string;
  options: Option[];
  placeholder: string;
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
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="h-9 w-full justify-between font-normal"
        >
          <span
            dir="auto"
            className={cn("truncate text-start", !value && "text-muted-foreground")}
          >
            {options.find((option) => option.value === value)?.label ?? (value || placeholder)}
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
          placeholder={placeholder}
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
                {query || placeholder}
              </button>
            ) : (
              filtered.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => select(o.value)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-sm px-3 py-2 text-sm hover:bg-accent focus:outline-none focus:bg-accent",
                    value === o.value && "bg-accent"
                  )}
                  dir="auto"
                >
                  <span className="truncate">{o.label}</span>
                  {value === o.value && <Check className="h-4 w-4 shrink-0 opacity-70" />}
                </button>
              ))
            )}
          </SortedOptions>
        </div>
      </PopoverContent>
    </Popover>
  );
}
