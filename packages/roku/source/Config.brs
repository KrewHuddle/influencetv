' Shared settings.
function ApiBase() as String
    return "https://influencetvnetwork.com"
end function

' How many shows to ask for in each channel row.
function RowLimit() as Integer
    return 30
end function

' Transit TV's channel: vertical micro dramas that live in their own app, not on TV.
function TransitSlug() as String
    return "transit-tv"
end function
