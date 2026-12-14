' Roku Advertising Framework library (loaded via bs_libs_required=roku_ads_lib in the manifest).
Library "Roku_Ads.brs"

' Shows with at least this many seconds get a mid-roll break halfway through.
function MidrollMinSeconds() as Integer
    return 480
end function

' Share of ad breaks handed to Roku's ad server (Roku's 30% inventory split).
function RokuBreakPercent() as Integer
    return 30
end function
