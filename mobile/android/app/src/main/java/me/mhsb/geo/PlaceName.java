package me.mhsb.geo;

/** A place in the browse tab's search list. */
record PlaceName(String id, String name, String kind, String searchName) {
    @Override public String toString() { return name; }
}
